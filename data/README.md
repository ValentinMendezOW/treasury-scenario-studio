# Synthetic input data

All demonstration inputs are fictional and live in `src/lib/seeds.ts` so the browser, database seeder, tests, and calculation engine consume one source of truth. The file contains the six-product portfolio, three scenarios, risk-factor definitions, assumptions, and a deterministic 36-month history generator.

No customer, employee, counterparty, or bank data is used. Rates are stored internally as decimal fractions; database scripts convert currency to integer cents and rates to integer millionths.
