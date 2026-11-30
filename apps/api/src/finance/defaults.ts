export const DEFAULT_CATEGORIES = {
  expense: [
    'Housing & rent',
    'Food & groceries',
    'Transport & fuel',
    'Education',
    'Utilities',
    'Healthcare',
    'Communication',
    'Family support',
    'Faith & community',
    'Personal care',
    'Entertainment',
    'Insurance',
    'Debt repayment',
    'Shopping',
    'Other expenses',
  ],
  income: [
    'Salary & wages',
    'Freelance / consultancy',
    'Business income',
    'Rental income',
    'Investment returns',
    'Gifts & support',
    'Agricultural income',
    'Other income',
  ],
} as const;

export const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
