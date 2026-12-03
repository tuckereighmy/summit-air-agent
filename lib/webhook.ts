import { createHash } from "node:crypto";
export const webhookSecret = () => createHash("sha256").update(`webhook:${process.env.BRAIN_TOKEN}`).digest("hex");
