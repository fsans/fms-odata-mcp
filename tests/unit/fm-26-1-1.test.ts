import { describe, test, expect, beforeEach, jest } from "@jest/globals";
import axios from "axios";
import {
  parseServerVersion,
  isFeatureSupported,
  buildFeatureReport,
  FM_FEATURE_MATRIX,
  FMServerVersion,
} from "../../src/fm-version";
import { ODataClient } from "../../src/odata-client";
import { ODataParser } from "../../src/odata-parser";
import { handleToolCall } from "../../src/tools/index";
import { connectionManager } from "../../src/connection";

jest.mock("axios");
const mockedAxios = axios as jest.Mocked<typeof axios>;

const v = (raw: string): FMServerVersion => {
  const [major, minor, patch] = raw.split(".").map(Number);
  return { major, minor, patch, raw };
};

const KEYS_26_1_1 = [
  "apply_count_aggregate",
  "apply_chained_transformations",
  "nested_expand",
  "expand_count",
  "custom_field_display_names",
  "webhook_delete_all",
  "webhook_closed_db_access",
  "webhook_invoke_clears_failures",
  "patch_maxpagesize",
  "apply_groupby_count_fixed",
  "crossjoin_orderby_fixed",
  "post_summary_fields_excluded",
  "post_decimal_precision_fixed",
  "crossjoin_apply_fixed",
  "concurrent_query_performance",
];

describe("26.1.1 feature matrix", () => {
  test("contains exactly the 15 canonical concepts", () => {
    const keys = Object.entries(FM_FEATURE_MATRIX)
      .filter(([, info]) => info.minVersion.raw === "26.1.1")
      .map(([key]) => key);
    expect(keys.sort()).toEqual([...KEYS_26_1_1].sort());
  });

  test.each(KEYS_26_1_1)("%s is gated between 26.1.0 and 26.1.1", (key) => {
    expect(isFeatureSupported(v("26.1.0"), key)).toBe(false);
    expect(isFeatureSupported(v("26.1.1"), key)).toBe(true);
  });

  test("parses a 26.1.1 ServerVersion annotation", () => {
    const parsed = parseServerVersion('<Annotation Term="ServerVersion" String="OData Engine 26.1.1" />');
    expect(parsed).toMatchObject({ major: 26, minor: 1, patch: 1 });
  });

  test("descriptions do not present maxpagesize as a write limit", () => {
    expect(FM_FEATURE_MATRIX.patch_maxpagesize.description).toMatch(/not.*limit.*updated/i);
    expect(FM_FEATURE_MATRIX.webhook_delete_all.description).toContain("POST");
    expect(buildFeatureReport(v("26.1.0")).expand_count.supported).toBe(false);
  });
});

describe("26.1.1 $apply expressions", () => {
  test("quotes names containing spaces or non-ASCII characters", () => {
    expect(
      ODataParser.buildApplyExpression(
        { method: "sum", alias: "Total", field: "Line Total" },
        ["Product ID", '"Already Quoted"', "位置", "FMFID:123", "Region"]
      )
    ).toBe(
      'groupby(("Product ID","Already Quoted","位置",FMFID:123,Region),aggregate("Line Total" with sum as Total))'
    );
  });
});

describe("26.1.1 client behavior", () => {
  let client: ODataClient;
  let get: jest.Mock<(url: string) => Promise<any>>;

  beforeEach(() => {
    get = jest.fn<(url: string) => Promise<any>>().mockResolvedValue({ data: {} });
    mockedAxios.create = jest.fn(() => ({
      get,
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
    })) as any;
    client = new ODataClient({
      server: "https://fms-a.example.com",
      database: "DB",
      user: "user_a",
      password: "pass",
    });
  });

  test("keeps $ literal inside $apply", async () => {
    await client.aggregateRecords("orders", "aggregate($count as Total)");
    expect(get.mock.calls[0][0]).toContain("$apply=aggregate($count%20as%20Total)");
  });

  test("keeps $, = and ; literal inside $expand", async () => {
    await client.queryRecords("orders", { expand: "Lines($count=true;$expand=Product)" });
    expect(get.mock.calls[0][0]).toContain("$expand=Lines($count=true;$expand=Product)");
  });

  test("normalizeFilter preserves quoted names with spaces", () => {
    expect(client.normalizeFilter('"Product ID" eq 5 and "Line Total" gt 1')).toBe(
      '"Product ID" eq 5 and "Line Total" gt 1'
    );
  });

  test("a self-closing property does not take the next property's FMFID", async () => {
    get.mockResolvedValue({
      data: `<Annotation Term="Org.OData.Core.V1.ProductVersion" String="26.1.1"/>
        <EntityType Name="t_">
          <Property Name="旧名" Type="Edm.String"/>
          <Property Name="新名" Type="Edm.String">
            <Annotation Term="com.filemaker.odata.FieldID" String="FMFID:111" />
          </Property>
        </EntityType>`,
    });
    await client.getServerVersion();
    expect(client.normalizeFilter("新名 eq 1")).toBe("FMFID:111 eq 1");
    expect(client.normalizeFilter("旧名 eq 1")).toBe('"旧名" eq 1');
  });
});

describe("26.1.1 aggregate tool gating", () => {
  const records = [
    { "Line Total": 10, Category: "A" },
    { "Line Total": 20, Category: "B" },
  ];
  let mock: any;

  function register(version: string | null) {
    mock = {
      getServerVersion: jest.fn<() => Promise<any>>().mockResolvedValue(version ? v(version) : null),
      normalizeFilter: (f: string) => f,
      queryRecords: jest.fn<() => Promise<any>>().mockResolvedValue({ value: records }),
      aggregateRecords: jest.fn<() => Promise<any>>().mockResolvedValue({
        value: [{ Total: 2, "Total@type": "Decimal" }],
      }),
    };
    connectionManager.clearClients();
    (connectionManager as any).clients.set("conn-a", mock);
    (connectionManager as any).currentConnectionName = "conn-a";
  }

  async function aggregate(args: Record<string, any>): Promise<string> {
    const result: any = await handleToolCall("fm_odata_aggregate", { table: "orders", alias: "Total", ...args });
    return result.content[0].text;
  }

  const payload = (text: string) => JSON.parse(text.slice(text.indexOf("{")));

  test("count is server-side on 26.1.1 and passes @type through", async () => {
    register("26.1.1");
    const text = await aggregate({ method: "count" });
    expect(mock.aggregateRecords).toHaveBeenCalledWith("orders", "aggregate($count as Total)");
    expect(text).toContain("Total@type");
    expect(text).not.toContain("[Compatibility]");
  });

  test("filter chain is server-side on 26.1.1", async () => {
    register("26.1.1");
    await aggregate({ method: "sum", field: "Line Total", filter: "x eq 1" });
    expect(mock.aggregateRecords).toHaveBeenCalledWith(
      "orders",
      'filter(x eq 1)/aggregate("Line Total" with sum as Total)'
    );
  });

  test("ungrouped count fallback uses the exact inline count", async () => {
    register("26.1.0");
    mock.queryRecords.mockResolvedValue({ "@odata.count": 25000, value: [{}] });
    const text = await aggregate({ method: "count", filter: "x eq 1" });
    expect(mock.aggregateRecords).not.toHaveBeenCalled();
    expect(mock.queryRecords).toHaveBeenCalledWith("orders", { filter: "x eq 1", count: true, top: 1 });
    expect(text).toContain("apply_count_aggregate");
    expect(text).toContain("apply_chained_transformations");
    expect(payload(text).value).toEqual([{ Total: 25000 }]);
  });

  test("filtered sum falls back below 26.1.1 and strips quotes for lookup", async () => {
    register("22.0.1");
    const text = await aggregate({ method: "sum", field: '"Line Total"', filter: "x eq 1" });
    expect(mock.aggregateRecords).not.toHaveBeenCalled();
    expect(text).toContain("apply_chained_transformations");
    expect(text).not.toContain("incomplete");
    expect(payload(text).value).toEqual([{ Total: 30 }]);
  });

  test("says when a fallback result may be truncated", async () => {
    register("22.0.1");
    mock.queryRecords.mockResolvedValue({ value: records, "@odata.nextLink": "next" });
    expect(await aggregate({ method: "sum", field: "Line Total", filter: "x eq 1" })).toContain("incomplete");
  });

  test("unknown version computes client-side", async () => {
    register(null);
    const text = await aggregate({ method: "sum", field: "Line Total" });
    expect(mock.aggregateRecords).not.toHaveBeenCalled();
    expect(text).toContain("unknown version");
  });

  test.each(["-1002", "8309"])("26.0.x falls back when the server returns %s", async (code) => {
    register("26.0.1");
    mock.aggregateRecords.mockRejectedValue(new Error(`OData Error [${code}]: parse failure`));
    const text = await aggregate({ method: "sum", field: "Line Total" });
    expect(text).toContain(code);
    expect(payload(text).value).toEqual([{ Total: 30 }]);
  });

  test("26.1.1 surfaces server errors", async () => {
    register("26.1.1");
    mock.aggregateRecords.mockRejectedValue(new Error("OData Error [-1002]: parse failure"));
    expect(await aggregate({ method: "sum", field: "Line Total" })).toMatch(/^Error:/);
  });

  test("expanded counts pass through query output", async () => {
    register("26.1.1");
    mock.queryRecords.mockResolvedValue({ value: [{ Lines: [], "Lines@count": 3 }] });
    const result: any = await handleToolCall("fm_odata_query_records", { table: "orders" });
    expect(result.content[0].text).toContain("Lines@count");
  });
});
