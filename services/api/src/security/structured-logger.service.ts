import { Injectable } from "@nestjs/common";

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "pin",
  "pinhash",
  "token",
  "refreshtoken",
  "accesstoken",
  "authorization",
  "cookie",
  "secret",
  "cardnumber",
  "cvv",
  "pan",
  "gstin",
  "phone",
]);

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitive(v);
      }
    }
    return out;
  }
  return value;
}

@Injectable()
export class StructuredLogger {
  log(event: string, context: Record<string, unknown> = {}): void {
    const entry = {
      level: "info",
      timestamp: new Date().toISOString(),
      event,
      ...(redactSensitive(context) as Record<string, unknown>),
    };
    console.log(JSON.stringify(entry));
  }

  warn(event: string, context: Record<string, unknown> = {}): void {
    const entry = {
      level: "warn",
      timestamp: new Date().toISOString(),
      event,
      ...(redactSensitive(context) as Record<string, unknown>),
    };
    console.warn(JSON.stringify(entry));
  }

  error(event: string, context: Record<string, unknown> = {}): void {
    const entry = {
      level: "error",
      timestamp: new Date().toISOString(),
      event,
      ...(redactSensitive(context) as Record<string, unknown>),
    };
    console.error(JSON.stringify(entry));
  }
}
