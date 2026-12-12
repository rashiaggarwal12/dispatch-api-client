import { describe, expect, it } from "vitest";
import { usesTransactionPooler } from "../src/db/postgres.js";

describe("usesTransactionPooler", () => {
  it("is true only for the transaction pooler port", () => {
    expect(
      usesTransactionPooler("postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres"),
    ).toBe(true);
    expect(
      usesTransactionPooler("postgresql://u:p@aws-0-x.pooler.supabase.com:5432/postgres"),
    ).toBe(false);
    expect(usesTransactionPooler("postgresql://u:p@db.example.supabase.co/postgres")).toBe(false);
    expect(usesTransactionPooler("not a url")).toBe(false);
  });
});
