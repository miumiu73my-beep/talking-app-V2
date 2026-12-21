// One atomic head, independent of the user's revision history. A repeated
// operation with the same expected revision and contents must be idempotent.
export type ComparisonHead = { revision: number; operationId: string; payload: string };
export interface ComparisonPort {
  read(): Promise<ComparisonHead | null>;
  replace(expectedRevision: number, operationId: string, payload: string): Promise<void>;
}
