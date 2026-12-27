import { ODataParser } from "../odata-parser.js";
import { logger } from "../logger.js";
import { isFeatureSupported } from "../fm-version.js";
import { parseHttpUrl } from "../url-security.js";
import type { ODataClient } from "../odata-client.js";
import { connectionParam, resolveClient } from "./odata.js";

/**
 * Webhook tools.
 *
 * A webhook sends database records to an outside URL, so the tools that create,
 * trigger or delete webhooks are only registered when FM_ALLOW_WEBHOOKS=true.
 */
export function webhooksEnabled(): boolean {
  return process.env.FM_ALLOW_WEBHOOKS === "true";
}

const webhookIdParam = {
  webhookId: { type: "number", description: "Webhook ID (see fm_odata_list_webhooks)" },
};
const confirmParam = {
  confirm: { type: "boolean", description: "Must be true to delete" },
};
const headerMap = (description: string) => ({
  type: "object",
  additionalProperties: { type: "string" },
  description,
});

const tool = (name: string, description: string, properties: object = {}, required: string[] = []) => ({
  name,
  description,
  inputSchema: { type: "object", properties: { ...properties, ...connectionParam }, required },
});

export const webhookReadTools = [
  tool("fm_odata_list_webhooks", "List the webhooks of the database. Header values and URL secrets are redacted."),
  tool("fm_odata_get_webhook", "Get one webhook by ID. Header values and URL secrets are redacted.", webhookIdParam, ["webhookId"]),
];

export const webhookWriteTools = [
  tool(
    "fm_odata_create_webhook",
    "Create a webhook that sends changed records of a table to a URL. This transmits database data " +
      "to that URL, so only use a destination the user asked for. In select and filter, do not use " +
      "the 'id' field unquoted.",
    {
      webhook: { type: "string", description: "Destination http(s) URL without embedded credentials" },
      tableName: { type: "string", description: "Table whose changes trigger the webhook" },
      endpointHeaders: headerMap("Headers sent to the destination"),
      queryHeaders: headerMap("Headers that control how the payload is generated"),
      notifySchemaChanges: { type: "boolean", description: "Also notify on schema changes" },
      select: { type: "string", description: "Comma-separated fields to include in the payload" },
      filter: { type: "string", description: "Only records matching this expression trigger the webhook" },
      maxFailedAttempts: { type: "number", description: "Attempts before the webhook stops (0 = unlimited)" },
    },
    ["webhook", "tableName"]
  ),
  tool(
    "fm_odata_invoke_webhook",
    "Trigger a webhook for specific records, sending them to its destination",
    {
      ...webhookIdParam,
      rowIds: { type: "array", items: { type: "number" }, minItems: 1, description: "FileMaker ROWIDs of the records to send. A ROWID is not the key in @id; read it with $select=ROWID." },
    },
    ["webhookId", "rowIds"]
  ),
  tool("fm_odata_delete_webhook", "Delete one webhook. Requires confirm: true.", { ...webhookIdParam, ...confirmParam }, [
    "webhookId",
    "confirm",
  ]),
  tool("fm_odata_delete_all_webhooks", "Delete every webhook of the database. Requires confirm: true.", confirmParam, [
    "confirm",
  ]),
];

/** Mask credentials and query values of a destination URL; drop its fragment. */
function redactUrl(raw: string): string {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*@)?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(raw);
  if (!match) return "***";
  const [, scheme, userinfo, rest, query] = match;
  const masked = query
    ?.slice(1)
    .split("&")
    .map((part) => (part.includes("=") ? `${part.slice(0, part.indexOf("="))}=***` : "***"))
    .join("&");
  return `${scheme}${userinfo ? "***@" : ""}${rest}${query ? `?${masked}` : ""}`;
}

/** Replace header values and URL secrets, which often carry tokens, before a webhook is shown. */
export function redactWebhook(hook: any): any {
  const out = { ...hook };
  if (typeof out.webhook === "string") {
    out.webhook = redactUrl(out.webhook);
  }
  for (const key of ["endpointHeaders", "queryHeaders", "headers"]) {
    if (out[key] && typeof out[key] === "object") {
      out[key] = Object.fromEntries(Object.keys(out[key]).map((name) => [name, "***"]));
    }
  }
  return out;
}

const text = (value: string, isError = false) => ({
  content: [{ type: "text", text: value }],
  ...(isError ? { isError } : {}),
});

async function createWebhook(client: ODataClient, args: any) {
  const { connection, ...definition } = args;
  parseHttpUrl(definition.webhook, "webhook URL");
  if (!definition.tableName) {
    return text("Error: tableName is required.", true);
  }
  const result = await client.addWebhook(definition);
  return text(`Webhook created:\n${JSON.stringify(result, null, 2)}`);
}

async function deleteAll(client: ODataClient) {
  if (isFeatureSupported(await client.getServerVersion(), "webhook_delete_all")) {
    await client.deleteAllWebhooks();
    return text("All webhooks deleted.");
  }
  const { webhooks = [] } = await client.listWebhooks();
  for (const hook of webhooks) {
    await client.deleteWebhook(hook.webhookID);
  }
  return text(`Deleted ${webhooks.length} webhook(s) individually (Webhook.DeleteAll needs FM Server 26.1.1+).`);
}

export async function handleWebhookTool(name: string, args: any = {}): Promise<any> {
  try {
    const { client, error } = resolveClient(args);
    if (!client) {
      return text(error!, true);
    }
    logger.debug(`Handling webhook tool: ${name}`);

    if (name.startsWith("fm_odata_delete") && args.confirm !== true) {
      return text("Error: deleting webhooks requires confirm: true.", true);
    }
    switch (name) {
      case "fm_odata_list_webhooks": {
        const data = await client.listWebhooks();
        return text(JSON.stringify({ ...data, webhooks: (data.webhooks ?? []).map(redactWebhook) }, null, 2));
      }
      case "fm_odata_get_webhook":
        return text(JSON.stringify(redactWebhook(await client.getWebhook(args.webhookId)), null, 2));
      case "fm_odata_create_webhook":
        return await createWebhook(client, args);
      case "fm_odata_invoke_webhook":
        if (!Array.isArray(args.rowIds) || !args.rowIds.length || !args.rowIds.every(Number.isInteger)) {
          return text("Error: rowIds must be a non-empty array of record IDs.", true);
        }
        await client.invokeWebhook(args.webhookId, args.rowIds);
        return text(`Webhook ${args.webhookId} invoked for ${args.rowIds.length} record(s).`);
      case "fm_odata_delete_webhook":
        await client.deleteWebhook(args.webhookId);
        return text(`Webhook ${args.webhookId} deleted.`);
      case "fm_odata_delete_all_webhooks":
        return await deleteAll(client);
      default:
        return text(`Unknown webhook tool: ${name}`, true);
    }
  } catch (error: any) {
    logger.error(`Error in ${name}:`, error);
    return text(ODataParser.formatError(error), true);
  }
}
