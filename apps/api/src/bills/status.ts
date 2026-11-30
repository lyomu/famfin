import { dateString } from '../finance/values.js';
export type BillStatus = 'upcoming' | 'overdue' | 'paid';
export function billStatus(dueDate: Date, activePayment: boolean, today: string): BillStatus {
  return activePayment ? 'paid' : dateString(dueDate) < today ? 'overdue' : 'upcoming';
}
