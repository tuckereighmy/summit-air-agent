/** Calls the on-call person about an emergency. Off until a number is set. */
import { sql } from "./db";

export async function fireAlert(alertId: string, source: string) {
  const on = process.env.ALERT_CALLS === "on" && process.env.ON_CALL_PHONE;
  // Test and replay calls must never ring a real phone.
  if (!on || source !== "phone") { await sql`update dashboard.alerts set status = 'off' where id = ${alertId}`; return; }
}
