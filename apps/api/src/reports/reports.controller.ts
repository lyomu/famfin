import { once } from 'node:events';
import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HouseholdScoped, Roles } from '../common/decorators.js';
import type { AppRequest } from '../common/request.js';
import { Errors } from '../common/swagger.js';
import { SummaryQuery } from '../finance/dto.js';
import { SummaryResponse } from '../finance/responses.js';
import { HouseholdsService } from '../households/households.service.js';
import { CsvQuery } from './dto.js';
import { ReportsService } from './reports.service.js';

async function write(res: Response, chunk: string) {
  if (res.destroyed) throw new Error('client_closed');
  if (!res.write(chunk)) await once(res, 'drain');
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly svc: ReportsService) {}
  @Get('summary')
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'Cash flow summary plus household position' })
  @ApiOkResponse({ type: SummaryResponse })
  @Errors()
  summary(@Req() req: AppRequest, @Query() q: SummaryQuery) {
    return this.svc.summary(HouseholdsService.ctx(req), q);
  }
  @Get('export.csv')
  @HouseholdScoped('read')
  @Roles('owner', 'administrator')
  @ApiOperation({ summary: 'Stream all matching transactions as formula-safe CSV' })
  @ApiOkResponse({ description: 'text/csv attachment' })
  @Errors()
  async csv(@Req() req: AppRequest, @Query() q: CsvQuery, @Res() res: Response) {
    const ctx = HouseholdsService.ctx(req),
      iterator = this.svc.csvRows(ctx, q)[Symbol.asyncIterator]();
    const first = await iterator.next();
    let count = 0;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="famfin-transactions-${this.svc.today()}.csv"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    try {
      await write(res, this.svc.csvHeader());
      if (!first.done) {
        await write(res, first.value);
        count++;
      }
      while (true) {
        const next = await iterator.next();
        if (next.done) break;
        await write(res, next.value);
        count++;
      }
      await this.svc.auditExport(
        ctx,
        'csv',
        count,
        !!(q.from || q.to || q.type || q.categoryId || q.q),
      );
      res.end();
    } catch (error) {
      res.destroy(error as Error);
    }
  }
  @Get('export.json')
  @HouseholdScoped('export')
  @Roles('owner')
  @ApiOperation({
    summary:
      'Stream full household data, including history and soft-deleted transactions; available after expiry',
  })
  @ApiOkResponse({ description: 'application/json attachment' })
  @Errors()
  async json(@Req() req: AppRequest, @Res() res: Response) {
    const ctx = HouseholdsService.ctx(req),
      household = await this.svc.household(ctx);
    let count = 0,
      current = '';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="famfin-household-${this.svc.today()}.json"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    try {
      await write(
        res,
        `{"schemaVersion":1,"generatedAt":${JSON.stringify(this.svc.generatedAt())},"household":${JSON.stringify(household)}`,
      );
      let firstItem = true;
      for await (const section of this.svc.jsonSections(ctx)) {
        if (section.name !== current) {
          if (current) await write(res, ']');
          current = section.name;
          firstItem = true;
          await write(res, `,"${current}":[`);
        }
        if (section.items.length) {
          const body = JSON.stringify(section.items).slice(1, -1);
          await write(res, `${firstItem ? '' : ','}${body}`);
          firstItem = false;
          count += section.items.length;
        }
      }
      if (current) await write(res, ']');
      await this.svc.auditExport(ctx, 'json', count);
      await write(res, '}');
      res.end();
    } catch (error) {
      res.destroy(error as Error);
    }
  }
}
