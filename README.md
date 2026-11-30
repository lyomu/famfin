# FamFin Codex implementation pack

This is a proposed implementation supplement, not source code or proof of implementation. Based on the uploaded 12-page FamFin Full-Stack Technical Documentation. The actual HTML prototype and source repository were not supplied; the initial audit must inspect them. All phases are unstarted.

1. Extract this archive. Merge `AGENTS.md`, `docs/` and `prompts/` into the root of the existing FamFin repository (do not overwrite existing instructions; reconcile them). Keep the original DOCX and HTML prototype available; the original specification has also been converted to Markdown in docs.
2. Review `docs/01-product-decisions.md`, confirm or revise the proposed choices and record approvals. The default monthly price of KES 299 resolves the inconsistent KES 199 seed/env only provisionally.
3. Open the repository in Codex. Use `prompts/00-start-implementation.md`. Review Phase 0 audit and results before advancing.
4. Use `prompts/01-phase-execution.md` for later phases individually. Verify each phase in the running application and commit only reviewed work.

References: OpenAI Codex repository guidance https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex ; Safaricom Daraja https://developer.safaricom.co.ke/ . Provider-specific callback authentication requirements and production deployment are unverified until the actual account/contract and environment are inspected.
