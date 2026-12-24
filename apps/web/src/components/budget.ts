/** Green under 70% used, amber to 90%, red above. Spending past the allocation is marked apart. */
export const budgetTone = (percentUsed: number, over = false) =>
  over ? 'over' : percentUsed > 90 ? 'red' : percentUsed >= 70 ? 'amber' : 'green';
