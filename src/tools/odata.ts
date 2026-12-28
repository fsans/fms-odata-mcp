import { connectionManager } from "../connection.js";
import { ODataParser } from "../odata-parser.js";
import { logger } from "../logger.js";
import { getConfig } from "../config.js";
import { featureWarning, isFeatureSupported } from "../fm-version.js";
import {
  SUPPORTED_CONTAINER_TYPES,
  normalizeAndValidateBase64,
  nextLinkOf,
} from "../odata-client.js";
import type { ODataClient, ScriptResult } from "../odata-client.js";

/**
 * Shared property definition for the optional per-call connection targeting param.
 * Added to every OData tool that requires an active session.
 */
export const connectionParam = {
  connection: {
    type: "string",
    description:
      "Optional connection name or session alias to use for this call. " +
      "When omitted the currently active connection is used. " +
      "Accepts both saved connection names (see fm_odata_list_connections) " +
      "and active session aliases (see fm_odata_list_active_sessions).",
  },
};

const recordIdHelp =
  "Primary key value from the record's @id (not the ROWID). For a compound key, pass everything " +
  "between the parentheses, e.g. 42,'abc'.";

const relationshipParams = {
  table: { type: "string", description: "Parent table name" },
  recordId: {
    type: "string",
    description: "Numeric key of the parent (the first value in its @id, not the ROWID). Compound keys are not supported.",
  },
  related: { type: "string", description: "Related table (navigation property in $metadata)" },
};
const relatedKeyParam = {
  relatedKey: { type: "string", description: "Numeric key of the related record (from its @id, not the ROWID)" },
};

/**
 * OData Tool Definitions
 */
export const odataTools = [
  // Metadata Tools
  {
    name: "fm_odata_get_service_document",
    description: "Get the OData service document listing all available tables/entity sets in the database",
    inputSchema: {
      type: "object",
      properties: { ...connectionParam },
      required: [],
    },
  },
  {
    name: "fm_odata_list_databases",
    description: "List the names of the databases on the server that the connection's account can access",
    inputSchema: {
      type: "object",
      properties: { ...connectionParam },
      required: [],
    },
  },
  {
    name: "fm_odata_get_metadata",
    description: "Get the OData metadata document (EDMX/XML) describing the database schema, tables, and fields",
    inputSchema: {
      type: "object",
      properties: { ...connectionParam },
      required: [],
    },
  },
  {
    name: "fm_odata_list_tables",
    description:
      "List all tables/entity sets available in the database (parsed from metadata). " +
      "On FileMaker Server 2026 (v26+) set includeDetails to true to also receive " +
      "table comments when they are present in the metadata. " +
      "Call fm_odata_get_server_version first to know whether includeDetails will have any effect.",
    inputSchema: {
      type: "object",
      properties: {
        includeDetails: {
          type: "boolean",
          description:
            "When true and the server is v26+, returns table names with their comments. " +
            "Defaults to false for backwards compatibility.",
        },
        ...connectionParam,
      },
      required: [],
    },
  },

  {
    name: "fm_odata_describe_table",
    description:
      "Get full field metadata for a single table, including types, nullability, " +
      "internal field IDs (FMFID), whether a field is computed or indexed, " +
      "permissions (Read vs Read/Write), and comments/AI annotations. " +
      "Requires FileMaker Server 2026 (v26+) for enriched details; on older servers " +
      "only name, type, and nullable are returned. " +
      "On 26.1.1+, custom display names appear as the field names; the original names are not " +
      "available from metadata, so FMFID is the stable identifier. " +
      "Call fm_odata_get_server_version first to know what detail level to expect.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name to describe",
        },
        ...connectionParam,
      },
      required: ["table"],
    },
  },

  // Script Tools
  {
    name: "fm_odata_run_script",
    description:
      "Run a FileMaker script server-side via OData. " +
      "Provide either scriptName (by name) or scriptId (by internal FMSID), but not both. " +
      "scriptId is preferred on FileMaker Server 2026 (v26+) because it remains stable if the script is renamed. " +
      "Optionally pass a scriptParam value (string, number, or JSON object). " +
      "Only scripts with web-compatible script steps can run; scripts that modify data must include Commit Records/Requests.",
    inputSchema: {
      type: "object",
      properties: {
        scriptName: {
          type: "string",
          description: "Name of the FileMaker script to run. Mutually exclusive with scriptId.",
        },
        scriptId: {
          type: "number",
          description: "Internal FileMaker script ID (FMSID). Available on v26+. Mutually exclusive with scriptName.",
        },
        scriptParam: {
          type: ["string", "number", "object"],
          description: "Optional parameter to pass to the script (string, number, or JSON object).",
        },
        ...connectionParam,
      },
      required: [],
    },
  },
  {
    name: "fm_odata_list_scripts",
    description:
      "List available FileMaker scripts from the OData metadata (FileMaker Server 2026 / v26+ only). " +
      "Returns script names, internal FMSIDs, parameter types, and return types when present in metadata. " +
      "On older servers this returns an empty list because scripts are not exposed in $metadata.",
    inputSchema: {
      type: "object",
      properties: { ...connectionParam },
      required: [],
    },
  },

  // Query Tools
  {
    name: "fm_odata_query_records",
    description: "Query records from a table with OData filter expressions and query options",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name (e.g., 'contact', 'address')",
        },
        filter: {
          type: "string",
          description: "OData $filter expression (e.g., \"FirstName eq 'John'\" or \"Age gt 25\")",
        },
        select: {
          type: "string",
          description: "Comma-separated list of fields to return (e.g., 'FirstName,LastName,Email')",
        },
        orderby: {
          type: "string",
          description: "OData $orderby expression (e.g., 'LastName asc' or 'Age desc')",
        },
        top: {
          type: "number",
          description: "Maximum number of records to return (pagination)",
        },
        skip: {
          type: "number",
          description: "Number of records to skip (pagination)",
        },
        expand: {
          type: "string",
          description: "Related records to expand (navigation properties). Nested $expand and $count=true inside $expand require FileMaker Server 26.1.1+.",
        },
        count: {
          type: "boolean",
          description: "Include total count of matching records",
        },
        compute: {
          type: "string",
          description: "OData $compute expression for computed fields, for example from fm_odata_cast select context",
        },
        ...connectionParam,
      },
      required: ["table"],
    },
  },
  {
    name: "fm_odata_get_record",
    description: "Get a single record by its ID",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordId: {
          type: "string",
          description: recordIdHelp,
        },
        select: {
          type: "string",
          description: "Comma-separated list of fields to return",
        },
        expand: {
          type: "string",
          description: "Related records to expand. Nested $expand and $count=true inside $expand require FileMaker Server 26.1.1+.",
        },
        ...connectionParam,
      },
      required: ["table", "recordId"],
    },
  },
  {
    name: "fm_odata_get_records",
    description: "Get records from a table (simple query without filters)",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        top: {
          type: "number",
          description: "Maximum number of records to return",
        },
        skip: {
          type: "number",
          description: "Number of records to skip",
        },
        ...connectionParam,
      },
      required: ["table"],
    },
  },
  {
    name: "fm_odata_count_records",
    description: "Count records in a table, optionally with a filter",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        filter: {
          type: "string",
          description: "OData $filter expression",
        },
        ...connectionParam,
      },
      required: ["table"],
    },
  },

  {
    name: "fm_odata_crossjoin",
    description:
      "Cross join two or more unrelated tables via $crossjoin. Always pass expand with a $select per table " +
      "(e.g. 'contact($select=first_name),email($select=address)'): without $expand FileMaker documents that " +
      "only record references are returned (26.1.1 instead returns all fields merged). " +
      "Fields are prefixed with the table name in filter and orderby (e.g. 'contact/email eq people/email'). " +
      "Every table used in filter must also be listed in expand. " +
      "Rows are flat: same-named fields from different tables appear as repeated JSON keys in table order. " +
      "$orderby and $apply work reliably only on FileMaker Server 26.1.1+.",
    inputSchema: {
      type: "object",
      properties: {
        tables: {
          type: "array",
          items: { type: "string" },
          minItems: 2,
          description: "Table names to join",
        },
        expand: { type: "string", description: "$expand expression listing the tables and fields to return" },
        filter: { type: "string", description: "$filter expression, including the join criteria" },
        orderby: { type: "string", description: "$orderby expression (e.g. 'contact/last_name desc')" },
        apply: { type: "string", description: "$apply expression (26.1.1+ only)" },
        top: { type: "number", description: "Maximum rows to return (default 100)" },
        skip: { type: "number", description: "Rows to skip" },
        count: { type: "boolean", description: "Include the total count of matching rows" },
        ...connectionParam,
      },
      required: ["tables"],
    },
  },

  // Relationship Tools
  {
    name: "fm_odata_get_related_records",
    description:
      "Get the records related to one record through a relationship. " +
      "To return only some fields, use fm_odata_get_record with expand instead.",
    inputSchema: {
      type: "object",
      properties: {
        ...relationshipParams,
        filter: { type: "string", description: "$filter expression on the related table" },
        orderby: { type: "string", description: "$orderby expression" },
        top: { type: "number", description: "Maximum records to return" },
        skip: { type: "number", description: "Records to skip" },
        count: { type: "boolean", description: "Include the total count" },
        ...connectionParam,
      },
      required: ["table", "recordId", "related"],
    },
  },
  {
    name: "fm_odata_create_related_record",
    description:
      "Create a record related to an existing record. If the server cannot create through the " +
      "relationship (error -1009), the record is created in the related table and then linked; " +
      "this takes several requests and is not atomic.",
    inputSchema: {
      type: "object",
      properties: {
        ...relationshipParams,
        data: { type: "object", description: "Field values for the new record" },
        ...connectionParam,
      },
      required: ["table", "recordId", "related", "data"],
    },
  },
  {
    name: "fm_odata_link_records",
    description: "Relate an existing record to a parent record (sets the relationship's match field)",
    inputSchema: {
      type: "object",
      properties: { ...relationshipParams, ...relatedKeyParam, ...connectionParam },
      required: ["table", "recordId", "related", "relatedKey"],
    },
  },
  {
    name: "fm_odata_unlink_records",
    description:
      "Remove the relationship between two records without deleting either one. Requires confirm: true.",
    inputSchema: {
      type: "object",
      properties: {
        ...relationshipParams,
        ...relatedKeyParam,
        confirm: { type: "boolean", description: "Must be true to unlink" },
        ...connectionParam,
      },
      required: ["table", "recordId", "related", "relatedKey", "confirm"],
    },
  },

  // Type Cast Tool (FileMaker Server v21.1+ / FileMaker 2024+)
  // Connection-free: builds expressions locally, no session needed.
  {
    name: "fm_odata_cast",
    description:
      "Build OData type-cast expressions (requires FileMaker Server v21.1 / FileMaker 2024 or later). " +
      "Returns expressions ready to use in the compute or filter parameters of fm_odata_query_records and fm_odata_query_all_records. " +
      "Casting tells the server to return a field value in a specific EDM primitive type, " +
      "avoiding the need for client-side conversion. " +
      "Call fm_odata_get_server_version first to verify your server supports this feature. " +
      "Example: cast 'StartDate' to Int64 for numeric date math, or 'Amount' to String for text comparison.",
    inputSchema: {
      type: "object",
      properties: {
        fields: {
          type: "array",
          description: "One or more fields to cast, each with a field name and target EDM type.",
          items: {
            type: "object",
            properties: {
              field: {
                type: "string",
                description: "Field name to cast (e.g. 'StartDate', 'Amount')",
              },
              type: {
                type: "string",
                enum: [
                  "String",
                  "Int32",
                  "Int64",
                  "Decimal",
                  "Double",
                  "Boolean",
                  "Date",
                  "TimeOfDay",
                  "DateTimeOffset",
                ],
                description: "Target EDM primitive type (e.g. 'Int64', 'String', 'Date')",
              },
            },
            required: ["field", "type"],
          },
          minItems: 1,
        },
        context: {
          type: "string",
          enum: ["select", "filter"],
          description:
            "Where the cast expression will be used. " +
            "'select' returns comma-separated $compute assignments with generated aliases. " +
            "'filter' returns individual cast() expressions to embed in a $filter expression. " +
            "Defaults to 'select'.",
        },
      },
      required: ["fields"],
    },
  },

  // Parameterized Filter Builder (FileMaker Server v21.1+ / FileMaker 2024+)
  // Connection-free: builds expressions locally, no session needed.
  {
    name: "fm_odata_build_filter",
    description:
      "Build a parameterized OData $filter expression (requires FileMaker Server v21.1 / FileMaker 2024 or later). " +
      "Write a filter template with @alias placeholders and supply values separately. " +
      "In 'resolved' mode (default) the aliases are substituted client-side and the result " +
      "can be used directly as the 'filter' argument of fm_odata_query_records. " +
      "In 'raw' mode the OData parameter alias query string is returned instead, " +
      "useful for constructing URLs manually. " +
      "String values are automatically single-quoted; numbers/booleans are passed through as-is. " +
      "Call fm_odata_get_server_version first to verify your server supports this feature. " +
      "Example: template 'Title eq @title and Status eq @status', " +
      "params { '@title': 'Wizard of Oz', '@status': 'Active' }.",
    inputSchema: {
      type: "object",
      properties: {
        template: {
          type: "string",
          description:
            "OData $filter template using @alias placeholders for values. " +
            "Example: \"Title eq @title and Age gt @minAge\"",
        },
        params: {
          type: "object",
          description:
            "Map of alias names (starting with @) to their values. " +
            "String values are auto-quoted; numbers and booleans are used as-is. " +
            "Example: { \"@title\": \"Wizard of Oz\", \"@minAge\": 18 }",
          additionalProperties: {
            oneOf: [
              { type: "string" },
              { type: "number" },
              { type: "boolean" },
              { type: "null" },
            ],
          },
        },
        mode: {
          type: "string",
          enum: ["resolved", "raw"],
          description:
            "'resolved' (default): substitutes alias values into the template and returns a plain filter string. " +
            "'raw': returns the OData parameterized query string form with aliases kept separate.",
        },
      },
      required: ["template", "params"],
    },
  },

  // Aggregation Tool (FileMaker Server v22.0.1+ / FileMaker 2025+)
  {
    name: "fm_odata_aggregate",
    description:
      "Aggregate records server-side using OData $apply (requires FileMaker Server v22.0.1 / FileMaker 2025 or later). " +
      "Groups records by one or more fields and computes sum, average, min, max, or count. " +
      "Returns only the summary rows — no need to fetch all records and compute client-side. " +
      "Using method 'count' or a filter requires FileMaker Server 26.1.1 or later. " +
      "When the server cannot run the request, the tool computes the result client-side and says so. " +
      "Example: sum of invoice amounts grouped by customer, or count of open cases per user.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        method: {
          type: "string",
          enum: ["sum", "average", "min", "max", "countdistinct", "count"],
          description:
            "Aggregation function. Use 'count' to count all matching records (no field needed). " +
            "Use 'countdistinct' to count unique values of a field.",
        },
        alias: {
          type: "string",
          description: "Name for the result column (e.g. 'TotalSales', 'AvgAge', 'Total')",
        },
        field: {
          type: "string",
          description:
            "Field to aggregate. Required for sum/average/min/max/countdistinct. " +
            "Omit when method is 'count'.",
        },
        groupBy: {
          type: "array",
          items: { type: "string" },
          description:
            "Fields to group by (e.g. ['Region', 'Status']). " +
            "Omit to aggregate across the whole table.",
        },
        filter: {
          type: "string",
          description:
            "OData $filter expression applied before aggregation (e.g. \"Status eq 'Active'\"). " +
            "Equivalent to a WHERE clause.",
        },
        ...connectionParam,
      },
      required: ["table", "method", "alias"],
    },
  },

  // CRUD Tools
  {
    name: "fm_odata_create_record",
    description: "Create a new record in a table",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        data: {
          type: "object",
          description: "Field values for the new record (JSON object with field names as keys)",
        },
        ...connectionParam,
      },
      required: ["table", "data"],
    },
  },
  {
    name: "fm_odata_update_record",
    description: "Update an existing record",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordId: {
          type: "string",
          description: recordIdHelp,
        },
        data: {
          type: "object",
          description: "Field values to update (JSON object with field names as keys)",
        },
        ...connectionParam,
      },
      required: ["table", "recordId", "data"],
    },
  },
  {
    name: "fm_odata_delete_record",
    description: "Delete a record",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordId: {
          type: "string",
          description: recordIdHelp,
        },
        ...connectionParam,
      },
      required: ["table", "recordId"],
    },
  },

  // Pagination Helper (Plan 014)
  {
    name: "fm_odata_query_all_records",
    description:
      "Query all matching records from a table, automatically following " +
      "@odata.nextLink pagination until all records are retrieved or maxRecords " +
      "is reached. Use this instead of fm_odata_query_records when you need the " +
      "complete result set and don't want to manually paginate with $top/$skip. " +
      "Falls back to $skip-based pagination when the server does not emit " +
      "@odata.nextLink. Default page size is 100 records; hard cap at 50,000 " +
      "records regardless of maxRecords. Server-wide cap configurable via " +
      "FM_MAX_RECORDS env var.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        filter: {
          type: "string",
          description: "OData $filter expression (e.g. \"Status eq 'Active'\")",
        },
        select: {
          type: "string",
          description: "Comma-separated list of fields to return (reduces payload size)",
        },
        orderby: {
          type: "string",
          description: "OData $orderby expression (e.g. 'Name asc')",
        },
        expand: {
          type: "string",
          description: "Related records to expand. Nested $expand and $count=true inside $expand require FileMaker Server 26.1.1+.",
        },
        compute: {
          type: "string",
          description: "OData $compute expression for computed fields, for example from fm_odata_cast select context",
        },
        pageSize: {
          type: "number",
          description:
            "Records per page (default: 100). Each page is a separate HTTP request. " +
            "Smaller pages = lower memory but more round-trips.",
          default: 100,
        },
        maxRecords: {
          type: "number",
          description:
            "Safety cap on total records returned (default: 10000, server-wide cap via " +
            "FM_MAX_RECORDS env var, hard maximum 50000). Prevents unbounded fetches.",
          default: 10000,
        },
        ...connectionParam,
      },
      required: ["table"],
    },
  },

  // Bulk CRUD Tools (Plan 013)
  {
    name: "fm_odata_create_records",
    description:
      "Create multiple records in a single call. " +
      "Uses OData $batch (multipart/mixed) for a single HTTP round-trip by default; " +
      "falls back to parallel HTTP requests if $batch is unavailable. " +
      "Maximum 100 records per call (configurable via FM_BATCH_MAX_ITEMS env var).",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        records: {
          type: "array",
          items: {
            type: "object",
            description: "Field values for each record (JSON object with field names as keys)",
          },
          minItems: 1,
          maxItems: 100,
        },
        strategy: {
          type: "string",
          enum: ["batch", "parallel"],
          description:
            "batch = OData $batch (single round-trip, default). " +
            "parallel = Promise.all (non-atomic, per-record error isolation).",
        },
        ...connectionParam,
      },
      required: ["table", "records"],
    },
  },
  {
    name: "fm_odata_update_records",
    description:
      "Update multiple records in a single call via OData $batch. " +
      "Maximum 100 records per call (configurable via FM_BATCH_MAX_ITEMS env var).",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        updates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              recordId: { type: "string", description: "Record ID to update" },
              data: { type: "object", description: "Field values to update" },
            },
            required: ["recordId", "data"],
          },
          minItems: 1,
          maxItems: 100,
        },
        strategy: {
          type: "string",
          enum: ["batch", "parallel"],
          description:
            "batch = OData $batch (single round-trip, default). " +
            "parallel = Promise.all (non-atomic, per-record error isolation).",
        },
        ...connectionParam,
      },
      required: ["table", "updates"],
    },
  },
  {
    name: "fm_odata_delete_records",
    description:
      "Delete multiple records in a single call via OData $batch. " +
      "Maximum 100 records per call (configurable via FM_BATCH_MAX_ITEMS env var).",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordIds: {
          type: "array",
          items: { type: "string", description: "Record ID to delete" },
          minItems: 1,
          maxItems: 100,
        },
        strategy: {
          type: "string",
          enum: ["batch", "parallel"],
          description:
            "batch = OData $batch (single round-trip, default). " +
            "parallel = Promise.all (non-atomic, per-record error isolation).",
        },
        ...connectionParam,
      },
      required: ["table", "recordIds"],
    },
  },

  // Container & Field Value Tools (Plan 018)
  {
    name: "fm_odata_upload_container",
    description:
      "Upload an image or PDF into a FileMaker container field on an existing record. " +
      "Supported media types: image/gif, image/png, image/jpeg, image/tiff, application/pdf. " +
      "mode 'base64' (default) sends an inline JSON PATCH with @com.filemaker.odata.Filename / " +
      "@com.filemaker.odata.ContentType annotations — FileMaker infers the media type from the " +
      "first bytes of the data. mode 'binary' decodes the base64 and sends a raw binary PATCH " +
      "with explicit Content-Type and Content-Disposition headers — use it if FileMaker " +
      "misidentifies the media type.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordId: {
          type: "string",
          description: "Record ID containing the target container field",
        },
        field: {
          type: "string",
          description:
            "Container field name (note: repeating container index is not supported on upload by FileMaker OData)",
        },
        base64Data: {
          type: "string",
          description:
            "Base64-encoded file content (raw base64 or data:...;base64,... URI)",
        },
        filename: {
          type: "string",
          description:
            "Filename to store in the container (e.g. 'invoice.pdf', 'photo.png')",
        },
        contentType: {
          type: "string",
          description:
            "MIME media type (supported by FileMaker OData: image/gif, image/png, image/jpeg, image/tiff, application/pdf)",
        },
        mode: {
          type: "string",
          enum: ["base64", "binary"],
          default: "base64",
          description:
            "'base64' (default): inline JSON PATCH with @com.filemaker.odata annotations. " +
            "'binary': decodes base64 and sends raw binary PATCH with Content-Type and Content-Disposition headers.",
        },
        ...connectionParam,
      },
      required: ["table", "recordId", "field", "base64Data", "filename", "contentType"],
    },
  },
  {
    name: "fm_odata_download_container",
    description:
      "Download binary content from a FileMaker container field via " +
      "GET /{table}({id})/{field}/$value. Container fields are excluded from normal " +
      "query/get record responses, so this tool is required to read them. " +
      "Returns { table, recordId, field, base64Data, contentType, sizeBytes, filename? }.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordId: {
          type: "string",
          description: "Record ID",
        },
        field: {
          type: "string",
          description: "Container field name or FMFID",
        },
        repetition: {
          type: "number",
          description:
            "Optional 1-based repetition index for repeating container fields (defaults to first repetition)",
        },
        ...connectionParam,
      },
      required: ["table", "recordId", "field"],
    },
  },
  {
    name: "fm_odata_get_field_value",
    description:
      "Get the raw unwrapped value of a single scalar field (text, number, date, timestamp) via " +
      "GET /{table}({id})/{field}/$value. Avoids fetching the entire record when only one field " +
      "value is needed. For container fields, use fm_odata_download_container instead.",
    inputSchema: {
      type: "object",
      properties: {
        table: {
          type: "string",
          description: "Table/entity set name",
        },
        recordId: {
          type: "string",
          description: "Record ID",
        },
        field: {
          type: "string",
          description: "Field name or FMFID",
        },
        repetition: {
          type: "number",
          description: "Optional 1-based repetition index for repeating fields",
        },
        ...connectionParam,
      },
      required: ["table", "recordId", "field"],
    },
  },
];

/**
 * Resolve the OData client for a tool call.
 *
 * When args.connection is provided the named session or saved connection is
 * looked up directly (saved connections are lazily loaded from config.json;
 * this does NOT change the active session pointer).
 * Otherwise the currently active session is used.
 */
export function resolveClient(args: any) {
  if (args?.connection) {
    const named = connectionManager.getClientByName(args.connection);
    if (!named) {
      return {
        client: null,
        error:
          `Connection or session "${args.connection}" not found. ` +
          `Use fm_odata_list_connections or fm_odata_list_active_sessions to see available connections.`,
      };
    }
    return { client: named, error: null };
  }
  const current = connectionManager.getCurrentClient();
  return {
    client: current,
    error: current
      ? null
      : "No active connection. Please set a connection first using fm_odata_set_connection or fm_odata_connect.",
  };
}

/**
 * OData Tool Handlers
 */
export async function handleODataTool(name: string, args: any): Promise<any> {
  try {
    // Connection-free tools — advisory version notice when a client is available
    if (name === "fm_odata_cast") {
      return await handleCast(args);
    }
    if (name === "fm_odata_build_filter") {
      return await handleBuildFilter(args);
    }

    const { client, error } = resolveClient(args);
    if (!client) {
      return {
        content: [{ type: "text", text: error! }],
        isError: true,
      };
    }

    const logArgs =
      args && typeof args.base64Data === "string"
        ? { ...args, base64Data: `<base64:${args.base64Data.length} chars>` }
        : args;
    logger.debug(`Handling OData tool: ${name}`, logArgs);

    switch (name) {
      // Metadata Tools
      case "fm_odata_get_service_document":
        return await handleGetServiceDocument(client);

      case "fm_odata_list_databases":
        return await handleListDatabases(client);

      case "fm_odata_get_metadata":
        return await handleGetMetadata(client);

      case "fm_odata_get_related_records":
      case "fm_odata_create_related_record":
      case "fm_odata_link_records":
      case "fm_odata_unlink_records":
        return await handleRelationship(name, client, args);

      case "fm_odata_crossjoin":
        return await handleCrossJoin(client, args);

      case "fm_odata_list_tables":
        return await handleListTables(client, args);

      case "fm_odata_describe_table":
        return await handleDescribeTable(client, args);

      // Script Tools
      case "fm_odata_run_script":
        return await handleRunScript(client, args);

      case "fm_odata_list_scripts":
        return await handleListScripts(client, args);

      // Query Tools
      case "fm_odata_query_records":
        return await handleQueryRecords(client, args);

      case "fm_odata_get_record":
        return await handleGetRecord(client, args);

      case "fm_odata_get_records":
        return await handleGetRecords(client, args);

      case "fm_odata_count_records":
        return await handleCountRecords(client, args);

      case "fm_odata_aggregate":
        return await handleAggregate(client, args);

      // Pagination Helper (Plan 014)
      case "fm_odata_query_all_records":
        return await handleQueryAllRecords(client, args);

      // CRUD Tools
      case "fm_odata_create_record":
        return await handleCreateRecord(client, args);

      case "fm_odata_update_record":
        return await handleUpdateRecord(client, args);

      case "fm_odata_delete_record":
        return await handleDeleteRecord(client, args);

      // Bulk CRUD Tools (Plan 013)
      case "fm_odata_create_records":
        return await handleCreateRecords(client, args);

      case "fm_odata_update_records":
        return await handleUpdateRecords(client, args);

      case "fm_odata_delete_records":
        return await handleDeleteRecords(client, args);

      // Container & Field Value Tools (Plan 018)
      case "fm_odata_upload_container":
        return await handleUploadContainer(client, args);

      case "fm_odata_download_container":
        return await handleDownloadContainer(client, args);

      case "fm_odata_get_field_value":
        return await handleGetFieldValue(client, args);

      default:
        return {
          content: [{ type: "text", text: `Unknown OData tool: ${name}` }],
          isError: true,
        };
    }
  } catch (error: any) {
    logger.error(`Error in ${name}:`, error);
    return {
      content: [{ type: "text", text: ODataParser.formatError(error) }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Metadata Tool Handlers
// ---------------------------------------------------------------------------

async function handleGetServiceDocument(client: any) {
  const serviceDoc = await client.getServiceDocument();
  return {
    content: [{ type: "text", text: ODataParser.formatServiceDocument(serviceDoc) }],
  };
}

async function handleListDatabases(client: ODataClient) {
  const names = await client.listDatabases();
  return {
    content: [{ type: "text", text: `Available databases:\n${names.join("\n")}` }],
  };
}

async function handleRelationship(name: string, client: ODataClient, args: any) {
  const { table, recordId, related, relatedKey } = args;
  const text = (value: string, isError?: boolean) => ({
    content: [{ type: "text", text: value }],
    ...(isError ? { isError } : {}),
  });
  if (!recordId || (name.endsWith("link_records") && !relatedKey)) {
    return text("Error: recordId and, for link/unlink, relatedKey are required.", true);
  }

  switch (name) {
    case "fm_odata_get_related_records": {
      const { filter, orderby, top, skip, count } = args;
      const data = await client.getRelatedRecords(table, recordId, related, { filter, orderby, top, skip, count });
      return text(JSON.stringify(data, null, 2));
    }
    case "fm_odata_create_related_record": {
      const data = await client.createRelatedRecord(table, recordId, related, args.data);
      return text(`Related record created:\n${JSON.stringify(data, null, 2)}`);
    }
    case "fm_odata_link_records":
      await client.linkRecords(table, recordId, related, relatedKey);
      return text(`Linked ${related}(${relatedKey}) to ${table}(${recordId}).`);
    default:
      if (args.confirm !== true) {
        return text("Error: unlinking requires confirm: true.", true);
      }
      await client.unlinkRecords(table, recordId, related, relatedKey);
      return text(`Unlinked ${related}(${relatedKey}) from ${table}(${recordId}).`);
  }
}

async function handleCrossJoin(client: ODataClient, args: any) {
  const { tables, expand, filter, orderby, apply, top, skip, count } = args;
  if (!Array.isArray(tables)) {
    return { content: [{ type: "text", text: "Error: tables must be an array of table names." }], isError: true };
  }

  const version = orderby || apply ? await client.getServerVersion() : null;
  // Older servers silently ignore $apply, which would pass raw rows off as aggregates.
  if (apply && version && !isFeatureSupported(version, "crossjoin_apply_fixed")) {
    return {
      content: [{ type: "text", text: featureWarning(version, "crossjoin_apply_fixed")! }],
      isError: true,
    };
  }
  const notices = [
    apply && featureWarning(version, "crossjoin_apply_fixed"),
    orderby && featureWarning(version, "crossjoin_orderby_fixed"),
  ].filter(Boolean);

  const body = await client.crossJoin(tables, {
    expand,
    filter,
    orderby,
    apply,
    top: top ?? (apply ? undefined : 100),
    skip,
    count,
  });
  return {
    content: [{ type: "text", text: [...notices, body].join("\n") }],
  };
}

async function handleGetMetadata(client: any) {
  const metadata = await client.getMetadata();
  return {
    content: [{ type: "text", text: metadata }],
  };
}

async function handleListTables(client: any, args: any) {
  const metadata = await client.getMetadata();
  const version = await client.getServerVersion();
  const tables = ODataParser.parseMetadataForTables(metadata, version ?? undefined);

  const includeDetails = args?.includeDetails === true;
  const lines = tables.map((t: { name: string; comment?: string }) => {
    if (includeDetails && t.comment) {
      return `${t.name} — ${t.comment}`;
    }
    return t.name;
  });

  return {
    content: [{ type: "text", text: `Available tables:\n${lines.join("\n")}` }],
  };
}

async function handleDescribeTable(client: any, args: any) {
  const metadata = await client.getMetadata();
  const version = await client.getServerVersion();
  const fields = ODataParser.parseMetadataForFields(
    metadata,
    args.table,
    version ?? undefined
  );

  if (fields.length === 0) {
    return {
      content: [
        {
          type: "text",
          text: `No fields found for table "${args.table}".`,
        },
      ],
    };
  }

  const enriched = version && isFeatureSupported(version, "metadata_comments");
  const header = enriched
    ? `Fields in "${args.table}" (v26+ enriched metadata):\n`
    : `Fields in "${args.table}":\n`;

  const lines = fields.map((f: any) => {
    const parts: string[] = [`  ${f.name}: ${f.type}`];
    if (!f.nullable) parts.push("not-null");
    if (f.maxLength !== undefined) parts.push(`maxLength=${f.maxLength}`);
    if (enriched) {
      if (f.fieldId) parts.push(`id=${f.fieldId}`);
      if (f.computed) parts.push("computed");
      if (f.indexed) parts.push("indexed");
      if (f.calculation) parts.push("calculation");
      if (f.permissions) parts.push(`perms=${f.permissions}`);
      if (f.comment) parts.push(`comment="${f.comment}"`);
      if (f.aiAnnotation) parts.push(`ai="${f.aiAnnotation}"`);
    }
    return parts.join("  ");
  });

  return {
    content: [
      {
        type: "text",
        text: header + lines.join("\n"),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Script Tool Handlers
// ---------------------------------------------------------------------------

async function handleRunScript(client: any, args: any) {
  const { scriptName, scriptId, scriptParam } = args;

  if (!scriptName && scriptId === undefined) {
    return {
      content: [{ type: "text", text: "Error: either scriptName or scriptId is required." }],
      isError: true,
    };
  }

  if (scriptName && scriptId !== undefined) {
    return {
      content: [{ type: "text", text: "Error: scriptName and scriptId are mutually exclusive. Provide one or the other." }],
      isError: true,
    };
  }

  const version = await client.getServerVersion();
  const warning = featureWarning(version, "run_scripts");

  let result: ScriptResult;

  if (scriptId !== undefined) {
    // Call by ID — preferred on v26+
    const idWarning = featureWarning(version, "script_metadata");
    result = await client.runScriptById(scriptId, scriptParam);

    const messages: string[] = [];
    if (warning) messages.push(warning);
    if (idWarning) messages.push(idWarning);

    const output = {
      scriptId,
      scriptParam: scriptParam ?? null,
      code: result.code,
      resultParameter: result.resultParameter,
      success: result.code === 0,
    };

    return {
      content: [{
        type: "text",
        text: messages.length > 0 ? `${messages.join("\n")}\n\n${JSON.stringify(output, null, 2)}` : JSON.stringify(output, null, 2),
      }],
      isError: result.code !== 0,
    };
  } else {
    // Call by name
    result = await client.runScript(scriptName, scriptParam);

    const output = {
      scriptName,
      scriptParam: scriptParam ?? null,
      code: result.code,
      resultParameter: result.resultParameter,
      success: result.code === 0,
    };

    return {
      content: [{
        type: "text",
        text: warning ? `${warning}\n\n${JSON.stringify(output, null, 2)}` : JSON.stringify(output, null, 2),
      }],
      isError: result.code !== 0,
    };
  }
}

async function handleListScripts(client: any, _args: any) {
  const metadata = await client.getMetadata();
  const scripts = ODataParser.parseMetadataForScripts(metadata);

  if (scripts.length === 0) {
    return {
      content: [{ type: "text", text: "No scripts found in metadata. Script listing requires FileMaker Server 2026 (v26+) or a server that exposes scripts in $metadata. On older servers you can still run scripts by name using fm_odata_run_script." }],
    };
  }

  const lines = scripts.map((s: { name: string; scriptId?: number; parameterType?: string; returnType?: string }) => {
    const parts: string[] = [s.name];
    if (s.scriptId !== undefined) parts.push(`FMSID:${s.scriptId}`);
    if (s.parameterType) parts.push(`param:${s.parameterType}`);
    if (s.returnType) parts.push(`returns:${s.returnType}`);
    return parts.join("  |  ");
  });

  return {
    content: [{ type: "text", text: `Available scripts (${scripts.length}):\n${lines.join("\n")}` }],
  };
}

// ---------------------------------------------------------------------------
// Query Tool Handlers
// ---------------------------------------------------------------------------

async function handleQueryRecords(client: any, args: any) {
  const response = await client.queryRecords(args.table, {
    filter: args.filter,
    select: args.select,
    orderby: args.orderby,
    top: args.top,
    skip: args.skip,
    expand: args.expand,
    count: args.count,
    compute: args.compute,
  });

  const summary = ODataParser.createQuerySummary(response);
  const formatted = ODataParser.formatQueryResponse(response);

  return {
    content: [{ type: "text", text: `${summary}\n\n${formatted}` }],
  };
}

async function handleGetRecord(client: any, args: any) {
  const record = await client.getRecord(args.table, args.recordId, {
    select: args.select,
    expand: args.expand,
  });

  return {
    content: [{ type: "text", text: ODataParser.formatRecordResponse(record) }],
  };
}

async function handleGetRecords(client: any, args: any) {
  const response = await client.queryRecords(args.table, {
    top: args.top,
    skip: args.skip,
  });

  const summary = ODataParser.createQuerySummary(response);
  const formatted = ODataParser.formatQueryResponse(response);

  return {
    content: [{ type: "text", text: `${summary}\n\n${formatted}` }],
  };
}

async function handleCountRecords(client: any, args: any) {
  const count = await client.countRecords(args.table, args.filter);
  return {
    content: [{ type: "text", text: `Total records in ${args.table}: ${count}` }],
  };
}

// ---------------------------------------------------------------------------
// Connection-free expression builders
// ---------------------------------------------------------------------------

/**
 * Attempt to fetch a version advisory for a connection-free tool.
 * Never throws — if no active client is available the notice is skipped.
 */
async function getAdvisoryNotice(args: any, feature: string): Promise<string | null> {
  try {
    const { client } = resolveClient(args);
    if (!client) return null;
    const version = await client.getServerVersion();
    return featureWarning(version, feature);
  } catch {
    return null;
  }
}

async function handleBuildFilter(args: any) {
  const { template, params, mode = "resolved" } = args;

  // Validate: all param keys must start with @
  const badKeys = Object.keys(params).filter((k: string) => !k.startsWith("@"));
  if (badKeys.length > 0) {
    return {
      content: [
        {
          type: "text",
          text: `Error: parameter alias names must start with '@'. Invalid: ${badKeys.join(", ")}`,
        },
      ],
      isError: true,
    };
  }

  // Advisory version notice (best-effort — never blocks the expression)
  const advisory = await getAdvisoryNotice(args, "build_filter");

  const result = ODataParser.buildParameterizedFilter(template, params, mode);

  const body =
    typeof result === "string"
      ? JSON.stringify({ filter: result }, null, 2)
      : JSON.stringify(result, null, 2);

  return {
    content: [
      {
        type: "text",
        text: advisory ? `${advisory}\n\n${body}` : body,
      },
    ],
  };
}

async function handleCast(args: any) {
  const { fields, context = "select" } = args;

  // Advisory version notice (best-effort — never blocks the expression)
  const advisory = await getAdvisoryNotice(args, "cast");

  const castFields = fields as Array<{ field: string; type: string }>;
  const castExpressions: string[] = castFields.map(
    ({ field, type }) => ODataParser.buildCastExpression(field, type)
  );

  let result: string;
  let usage: string;
  let computedFields: Array<{ field: string; type: string; alias: string }> | undefined;

  if (context === "filter") {
    result = castExpressions.join("\n");
    usage =
      "Use each cast expression inside a $filter expression, e.g.:\n" +
      castExpressions.map((e) => `  $filter=${e} eq <value>`).join("\n");
  } else {
    const usedAliases = new Set<string>();
    computedFields = castFields.map(({ field, type }) => {
      const baseAlias = ODataParser.buildCastAlias(field, type);
      let alias = baseAlias;
      let suffix = 2;
      while (usedAliases.has(alias)) alias = `${baseAlias}_${suffix++}`;
      usedAliases.add(alias);
      return { field, type, alias };
    });
    result = computedFields
      .map(({ field, type, alias }) => ODataParser.buildCastComputeExpression(field, type, alias))
      .join(",");
    usage =
      "Pass this value as the compute parameter of fm_odata_query_records or fm_odata_query_all_records. " +
      "The generated aliases are returned as computed fields; include original fields in select when needed.";
  }

  const body = JSON.stringify(
    { castExpression: result, usage, ...(computedFields ? { computedFields } : {}) },
    null,
    2
  );

  return {
    content: [
      {
        type: "text",
        text: advisory ? `${advisory}\n\n${body}` : body,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

async function handleAggregate(client: any, args: any) {
  const { table, method, alias, field, groupBy, filter } = args;

  if (method !== "count" && !field) {
    return {
      content: [{ type: "text", text: `Error: 'field' is required when method is '${method}'.` }],
      isError: true,
    };
  }

  // Version check — fall back to client-side computation when the server lacks
  // any $apply capability the expression needs
  const version = await client.getServerVersion();
  const versionStr = version ? `FM Server ${version.raw}` : "FM Server (unknown version)";
  const required = [
    "aggregate",
    ...(method === "count" ? ["apply_count_aggregate"] : []),
    ...(filter ? ["apply_chained_transformations"] : []),
  ];
  const missing = required.filter((feature) => !isFeatureSupported(version, feature));
  let reason = missing.map((feature) => featureWarning(version, feature)).join(" ");

  if (missing.length === 0) {
    // Normalize the filter so non-ASCII identifiers are quoted (or resolved
    // to FMFID on v26+) before being embedded in the $apply expression.
    // buildUrl only encodes the whole string; it does not run
    // normalizeFilter on the filter portion inside $apply.
    const normalizedFilter = filter ? client.normalizeFilter(filter) : undefined;
    const applyExpression = ODataParser.buildApplyExpression(
      { method, alias, field },
      groupBy,
      normalizedFilter
    );
    logger.debug(`Aggregating ${table} with $apply=${applyExpression}`);
    try {
      const response = await client.aggregateRecords(table, applyExpression);
      return {
        content: [{ type: "text", text: ODataParser.formatResponse(response) }],
      };
    } catch (error: any) {
      // Early 26.0.x servers fail to parse some $apply expressions
      const code = /OData Error \[(-1002|8309)\]/.exec(error?.message)?.[1];
      if (!code || version.major !== 26 || isFeatureSupported(version, "apply_count_aggregate")) {
        throw error;
      }
      reason = `The server rejected $apply with error ${code}, a known issue before 26.1.1.`;
    }
  }

  const clientSideResponse = (value: Record<string, any>[], detail: string) => ({
    content: [
      {
        type: "text",
        text:
          `[Compatibility] ${versionStr} cannot run this $apply request. ${detail} ${reason}\n\n` +
          JSON.stringify({ "@odata.context": `client-side`, value }, null, 2),
      },
    ],
  });

  // An ungrouped count is exact at any table size through the inline $count
  if (method === "count" && !groupBy?.length) {
    const response = await client.queryRecords(table, { filter, count: true, top: 1 });
    const total = response["@odata.count"] ?? response["@count"];
    if (total !== undefined) {
      return clientSideResponse(
        [{ [alias]: Number(total) }],
        "Result taken from the server's inline $count."
      );
    }
  }

  // Client-side fallback: fetch up to 10 000 records and compute locally
  const CAP = 10_000;
  logger.debug(`Aggregate fallback: fetching up to ${CAP} records from ${table}`);
  const fetchResponse = await client.queryRecords(table, {
    filter: filter ?? undefined,
    top: CAP,
  });
  const records: Record<string, any>[] = fetchResponse.value ?? [];
  const recordCount = records.length;
  const truncated = recordCount >= CAP || !!nextLinkOf(fetchResponse);

  // Record keys carry no identifier quotes
  const unquote = (name: string) => name.replace(/^"(.*)"$/, "$1");
  const result = computeClientSideAggregate(
    records,
    method,
    field && unquote(field),
    alias,
    groupBy?.map(unquote)
  );

  return clientSideResponse(
    result,
    `Result computed client-side from ${recordCount} record${recordCount !== 1 ? "s" : ""} (cap: ${CAP}).` +
      (truncated ? " More records may exist, so the result may be incomplete." : "")
  );
}

// ---------------------------------------------------------------------------
// Pagination Helper Handler (Plan 014)
// ---------------------------------------------------------------------------

async function handleQueryAllRecords(client: any, args: any) {
  const config = getConfig();
  // Server-wide cap from env var (default 10000). Tool param can lower it
  // but not raise it above the server cap. Hard maximum is 50000.
  const serverCap = config.filemaker.maxRecords ?? 10000;
  const HARD_CAP = 50000;
  const requestedMax = args.maxRecords ?? serverCap;
  const effectiveMax = Math.min(requestedMax, serverCap, HARD_CAP);
  const pageSize = args.pageSize ?? 100;

  const options: any = {};
  if (args.filter) options.filter = args.filter;
  if (args.select) options.select = args.select;
  if (args.orderby) options.orderby = args.orderby;
  if (args.expand) options.expand = args.expand;
  if (args.compute) options.compute = args.compute;

  const result = await client.queryAllRecords(
    args.table,
    options,
    pageSize,
    effectiveMax
  );

  return {
    content: [{ type: "text", text: ODataParser.formatQueryAllResponse(result) }],
  };
}

// ---------------------------------------------------------------------------
// Client-side aggregate helpers
// ---------------------------------------------------------------------------

/**
 * Compute an aggregation locally over an array of records.
 * Supports groupBy (returns one row per group) or ungrouped (single row).
 */
function computeClientSideAggregate(
  records: Record<string, any>[],
  method: string,
  field: string | undefined,
  alias: string | undefined,
  groupBy: string[] | undefined
): Record<string, any>[] {
  const outputAlias = alias ?? (field ? `${method}_${field}` : method);

  if (groupBy && groupBy.length > 0) {
    const groups = new Map<string, Record<string, any>[]>();
    for (const rec of records) {
      // Build a composite key from all groupBy fields so multi-field
      // groupings don't collapse into a single bucket.
      const key = groupBy.map((g) => String(rec[g] ?? "")).join("\u0000");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(rec);
    }
    const rows: Record<string, any>[] = [];
    for (const [, groupRecords] of groups) {
      const row: Record<string, any> = {};
      // Re-emit each groupBy field with its value from the first record of
      // the group (all records in the group share the same values).
      const sample = groupRecords[0];
      for (const g of groupBy) {
        row[g] = sample[g];
      }
      row[outputAlias] = aggregateValue(groupRecords, method, field);
      rows.push(row);
    }
    return rows;
  }

  return [{ [outputAlias]: aggregateValue(records, method, field) }];
}

function aggregateValue(
  records: Record<string, any>[],
  method: string,
  field: string | undefined
): number | null {
  const m = method.toLowerCase();

  if (m === "count") return records.length;
  if (!field) return null;

  // countdistinct works on any value type — handle before numeric filter.
  // Exclude null/undefined so records missing the field don't inflate the count.
  if (m === "countdistinct") {
    const seen = new Set();
    for (const r of records) {
      const v = r[field];
      if (v !== null && v !== undefined) seen.add(v);
    }
    return seen.size;
  }

  const nums = records
    .map((r) => {
      const v = r[field];
      return v !== null && v !== undefined && !isNaN(Number(v)) ? Number(v) : null;
    })
    .filter((v): v is number => v !== null);

  if (nums.length === 0) return null;

  switch (m) {
    case "sum":     return nums.reduce((a, b) => a + b, 0);
    case "average": return nums.reduce((a, b) => a + b, 0) / nums.length;
    case "min":     return Math.min(...nums);
    case "max":     return Math.max(...nums);
    default:        return null;
  }
}

// ---------------------------------------------------------------------------
// CRUD Tool Handlers
// ---------------------------------------------------------------------------

async function handleCreateRecord(client: any, args: any) {
  const newRecord = await client.createRecord(args.table, args.data);
  return {
    content: [
      {
        type: "text",
        text: `Record created successfully:\n${ODataParser.formatRecordResponse(newRecord)}`,
      },
    ],
  };
}

async function handleUpdateRecord(client: any, args: any) {
  await client.updateRecord(args.table, args.recordId, args.data);
  return {
    content: [
      {
        type: "text",
        text: `Record ${args.recordId} in ${args.table} updated successfully.`,
      },
    ],
  };
}

async function handleDeleteRecord(client: any, args: any) {
  await client.deleteRecord(args.table, args.recordId);
  return {
    content: [
      {
        type: "text",
        text: `Record ${args.recordId} deleted from ${args.table} successfully.`,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Bulk CRUD Tool Handlers (Plan 013)
// ---------------------------------------------------------------------------

/**
 * Resolve the batch max-items cap from config (env var FM_BATCH_MAX_ITEMS,
 * default 100). The tool schema also enforces maxItems=100, but the env var
 * allows raising the cap for deployments that need it.
 */
function getBatchMaxItems(): number {
  const config = getConfig();
  return config.filemaker.batchMaxItems ?? 100;
}

async function handleCreateRecords(client: any, args: any) {
  const maxItems = getBatchMaxItems();
  if (args.records.length > maxItems) {
    return {
      content: [{ type: "text", text: `Too many records: ${args.records.length}. Maximum is ${maxItems} (configurable via FM_BATCH_MAX_ITEMS).` }],
      isError: true,
    };
  }
  const strategy = args.strategy ?? "batch";
  const result = await client.batchCreateRecords(args.table, args.records, strategy);
  return { content: [{ type: "text", text: ODataParser.formatBatchResult(result) }] };
}

async function handleUpdateRecords(client: any, args: any) {
  const maxItems = getBatchMaxItems();
  if (args.updates.length > maxItems) {
    return {
      content: [{ type: "text", text: `Too many updates: ${args.updates.length}. Maximum is ${maxItems} (configurable via FM_BATCH_MAX_ITEMS).` }],
      isError: true,
    };
  }
  const strategy = args.strategy ?? "batch";
  const result = await client.batchUpdateRecords(args.table, args.updates, strategy);
  return { content: [{ type: "text", text: ODataParser.formatBatchResult(result) }] };
}

async function handleDeleteRecords(client: any, args: any) {
  const maxItems = getBatchMaxItems();
  if (args.recordIds.length > maxItems) {
    return {
      content: [{ type: "text", text: `Too many record IDs: ${args.recordIds.length}. Maximum is ${maxItems} (configurable via FM_BATCH_MAX_ITEMS).` }],
      isError: true,
    };
  }
  const strategy = args.strategy ?? "batch";
  const result = await client.batchDeleteRecords(args.table, args.recordIds, strategy);
  return { content: [{ type: "text", text: ODataParser.formatBatchResult(result) }] };
}

// ---------------------------------------------------------------------------
// Container & Field Value Tool Handlers (Plan 018)
// ---------------------------------------------------------------------------

async function handleUploadContainer(client: any, args: any) {
  const mode = args.mode ?? "base64";
  if (mode !== "base64" && mode !== "binary") {
    return {
      content: [{ type: "text", text: `Error: invalid mode "${args.mode}". Expected "base64" or "binary".` }],
      isError: true,
    };
  }

  const warnings: string[] = [];
  const normalizedType = String(args.contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!(SUPPORTED_CONTAINER_TYPES as readonly string[]).includes(normalizedType)) {
    warnings.push(
      `Content-Type '${args.contentType}' is outside FileMaker OData's documented container types ` +
      `(image/gif, image/png, image/jpeg, image/tiff, application/pdf); the server may reject the upload.`
    );
  }

  if (mode === "base64") {
    const res = await client.uploadContainerBase64(
      args.table,
      args.recordId,
      args.field,
      args.base64Data,
      args.filename,
      args.contentType
    );
    if (res.detectedMime === null) {
      warnings.push(
        "FileMaker OData infers base64 container media types from the first bytes of the data, " +
        "and these bytes did not match a standard GIF/PNG/JPEG/TIFF/PDF signature. " +
        "If the media type is misidentified, retry with mode: 'binary'."
      );
    } else if (res.detectedMime !== normalizedType) {
      warnings.push(
        `Declared contentType '${args.contentType}' differs from magic-byte signature '${res.detectedMime}'. ` +
        "FileMaker OData infers base64 container media types from the first bytes; " +
        "retry with mode: 'binary' to force an explicit Content-Type header."
      );
    }
    const output = {
      ok: true,
      table: args.table,
      recordId: args.recordId,
      field: args.field,
      filename: args.filename,
      contentType: args.contentType,
      mode: "base64",
      sizeBytes: res.sizeBytes,
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    };
    return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
  }

  // mode === "binary" — decode base64 and send raw bytes with explicit headers
  const { buffer } = normalizeAndValidateBase64(args.base64Data);
  const res = await client.uploadContainerBinary(
    args.table,
    args.recordId,
    args.field,
    buffer,
    args.filename,
    args.contentType
  );
  const output = {
    ok: true,
    table: args.table,
    recordId: args.recordId,
    field: args.field,
    filename: args.filename,
    contentType: args.contentType,
    mode: "binary",
    sizeBytes: res.sizeBytes,
    ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
  };
  return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
}

async function handleDownloadContainer(client: any, args: any) {
  const res = await client.downloadContainer(
    args.table,
    args.recordId,
    args.field,
    args.repetition
  );
  const output = {
    table: args.table,
    recordId: args.recordId,
    field: args.field,
    ...(args.repetition !== undefined ? { repetition: args.repetition } : {}),
    base64Data: res.base64Data,
    contentType: res.contentType,
    sizeBytes: res.sizeBytes,
    ...(res.filename ? { filename: res.filename } : {}),
  };
  return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
}

async function handleGetFieldValue(client: any, args: any) {
  const res = await client.getFieldValue(
    args.table,
    args.recordId,
    args.field,
    args.repetition
  );
  if (res.isBinaryContainer) {
    return {
      content: [{
        type: "text",
        text:
          `Field "${args.field}" returned binary media (${res.contentType}). ` +
          `Use fm_odata_download_container to retrieve container fields as base64.`,
      }],
      isError: true,
    };
  }
  return {
    content: [{ type: "text", text: res.value === null ? "null" : res.value }],
  };
}
