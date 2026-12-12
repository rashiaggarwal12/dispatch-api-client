import { MASK, maskText } from "@dispatch/shared";

const HEADER_LINE =
  /\b(authorization|proxy-authorization|cookie|set-cookie|x-api-key)(\s*[:=]\s*)([^\r\n,;]+)/gi;
const MAX_SECRETS = 1000;

/**
 * Masks values that came from secret variables and sensitive headers in anything written to the
 * log. Values are only kept in memory.
 */
export class LogMasker {
  private readonly secrets = new Set<string>();

  /** Remember secret values so later log lines mask them. */
  add(values: readonly string[]): void {
    for (const v of values) {
      if (v.length < 3) continue; // masking one or two characters would mangle every log line
      this.secrets.delete(v);
      this.secrets.add(v);
    }
    while (this.secrets.size > MAX_SECRETS) {
      const oldest = this.secrets.values().next().value as string;
      this.secrets.delete(oldest);
    }
  }

  mask(value: unknown): unknown {
    if (typeof value === "string") return this.maskString(value);
    if (value instanceof Error) {
      const copy = new Error(this.maskString(value.message));
      copy.name = value.name;
      return copy;
    }
    if (Array.isArray(value)) return value.map((v) => this.mask(v));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = /^(authorization|cookie|set-cookie|x-api-key|password|token)$/i.test(k)
          ? MASK
          : this.mask(v);
      }
      return out;
    }
    return value;
  }

  private maskString(text: string): string {
    return maskText(text, [...this.secrets]).replace(
      HEADER_LINE,
      (_all, name: string, sep: string) => `${name}${sep}${MASK}`,
    );
  }
}
