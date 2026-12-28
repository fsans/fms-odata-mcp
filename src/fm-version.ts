/**
 * FileMaker Server version detection, comparison, and feature compatibility.
 *
 * Detection reads the OData $metadata XML (lazy, cached per ODataClient).
 * Priority order:
 *   1. <Annotation Term="Org.OData.Core.V1.ProductVersion" String="x.x.x.build"/>
 *   2. Version attribute on the edmx:Edmx root element (older FM Server builds)
 *   3. null (unknown) — tools proceed with a warning, never a hard error
 */

export interface FMServerVersion {
  major: number;
  minor: number;
  patch: number;
  /** Raw string exactly as found in the XML, e.g. "21.1.2.500" */
  raw: string;
}

export interface FeatureInfo {
  /** Minimum FM Server version that supports this feature */
  minVersion: FMServerVersion;
  /** Human-readable description of the feature */
  description: string;
  /** What happens when the server is too old */
  fallback: string;
}

export const FM_FEATURE_MATRIX: Record<string, FeatureInfo> = {
  basic_odata: {
    minVersion: { major: 19, minor: 0, patch: 0, raw: "19.0.0" },
    description: "Core OData 4.01 operations (query, CRUD, metadata)",
    fallback: "n/a — all core tools require at least FM Server 19",
  },
  cast: {
    minVersion: { major: 21, minor: 1, patch: 0, raw: "21.1.0" },
    description: "OData cast() type coercion and $compute expressions (FileMaker 2024)",
    fallback: "Expression is still returned as-is; server may reject it at runtime",
  },
  build_filter: {
    minVersion: { major: 21, minor: 1, patch: 0, raw: "21.1.0" },
    description: "Parameterized $filter via OData @alias substitution (FileMaker 2024)",
    fallback: "Expression is still returned as-is; server may reject it at runtime",
  },
  aggregate: {
    minVersion: { major: 22, minor: 0, patch: 1, raw: "22.0.1" },
    description: "Server-side aggregation via OData $apply (FileMaker 2025)",
    fallback: "Client-side computation over up to 10 000 records",
  },
  metadata_comments: {
    minVersion: { major: 26, minor: 0, patch: 0, raw: "26.0.0" },
    description: "Table/field comments and AI annotations exposed in $metadata (FileMaker 2026)",
    fallback: "Metadata is parsed without comments/annotations",
  },
  run_scripts: {
    minVersion: { major: 19, minor: 0, patch: 0, raw: "19.0.0" },
    description: "Execute FileMaker scripts via OData POST /Script.{name} (all FM Server 19+)",
    fallback: "n/a — script execution requires at least FM Server 19",
  },
  script_metadata: {
    minVersion: { major: 26, minor: 0, patch: 0, raw: "26.0.0" },
    description: "Script metadata (FMSID, parameter type, return type) in $metadata (FileMaker 2026)",
    fallback: "Only call-by-name is available; script IDs cannot be resolved from metadata",
  },
  field_id_in_metadata: {
    minVersion: { major: 26, minor: 0, patch: 0, raw: "26.0.0" },
    description: "Internal field IDs (FMFID) exposed in $metadata Property annotations (FileMaker 2026)",
    fallback: "Auto-quoting of non-ASCII identifiers in $filter",
  },

  // FileMaker Server 26.1.1+ features. Each comment names the matching
  // fms-odata-spec featureReleases key.
  // applyCount
  apply_count_aggregate: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "aggregate($count as Alias) in the $apply query option",
    fallback: "Counts are computed client-side",
  },
  // applyTransformationChaining
  apply_chained_transformations: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "Chained $apply transformations such as filter()/groupby() (documented maximum: three)",
    fallback: "Filtered aggregations are computed client-side",
  },
  // nestedExpand
  nested_expand: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "Nested $expand inside an $expand clause",
    fallback: "Expand one level and query deeper relations separately",
  },
  // expandCount
  expand_count: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "$count=true inside $expand, returned as <navigation>@count",
    fallback: "Count related records with separate queries",
  },
  // fieldDisplayNames
  custom_field_display_names: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "Custom field display names used as $metadata property names and response keys (no mapping back to original names)",
    fallback: "Use the original field names",
  },
  // webhookDeleteAll
  webhook_delete_all: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "POST /{database}/Webhook.DeleteAll deletes all webhooks of a database (not valid inside $batch)",
    fallback: "Delete webhooks individually by ID",
  },
  // webhookClosedDatabaseAccess
  webhook_closed_db_access: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "Webhook.GetAll and Webhook.DeleteAll work on a closed database with the webhook creator's credentials (error -1064 on mismatch)",
    fallback: "Open the database on the host before calling webhook operations",
  },
  // webhookInvokeResetsFailedAttempts
  webhook_invoke_clears_failures: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "A successful Webhook.Invoke(id) clears failedAttempts",
    fallback: "The failure counter is not cleared by invoking the webhook",
  },
  // patchMaxPageSize
  patch_maxpagesize: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "PATCH accepts Prefer: maxpagesize, which sizes the response only; it does not limit the number of records updated",
    fallback: "Make $filter match only the records to be modified",
  },
  // groupbyCountAllGroups
  apply_groupby_count_fixed: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "$apply=groupby with count enabled counts all groups",
    fallback: "The count may reflect only the first group",
  },
  // crossJoinOrderBy
  crossjoin_orderby_fixed: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "$orderby in $crossjoin requests no longer fails",
    fallback: "Sort $crossjoin results client-side",
  },
  // postOmitsSummaryFields
  post_summary_fields_excluded: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "POST responses no longer include summary field contents",
    fallback: "Ignore summary fields in POST responses",
  },
  // postDecimalPrecision
  post_decimal_precision_fixed: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "POST no longer rounds decimals to six significant digits",
    fallback: "Verify decimal values after creating records",
  },
  // crossJoinApply
  crossjoin_apply_fixed: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "$apply in $crossjoin requests is no longer silently ignored",
    fallback: "Aggregate $crossjoin results client-side",
  },
  // concurrentSameTableQueryPerformance
  concurrent_query_performance: {
    minVersion: { major: 26, minor: 1, patch: 1, raw: "26.1.1" },
    description: "Faster queries on a table used by a long-running OData call",
    fallback: "Such queries may be slow",
  },
};

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * Extract a three-part semver from a raw version string that may contain a
 * build number (e.g. "21.1.2.500" → major=21, minor=1, patch=2).
 */
function parseVersionString(raw: string): FMServerVersion | null {
  const m = raw.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return {
    major: parseInt(m[1], 10),
    minor: parseInt(m[2], 10),
    patch: parseInt(m[3], 10),
    raw: raw.trim(),
  };
}

/**
 * Parse the FileMaker Server version from an OData $metadata XML string.
 *
 * Strategy 1 — Annotation Term (preferred, present in FM Server 19+):
 *   <Annotation Term="Org.OData.Core.V1.ProductVersion" String="21.1.2.500"/>
 *
 * Strategy 2 — edmx:Edmx Version attribute (older builds, value is OData
 *   spec version "4.0", not the FM version, so we skip if it looks like "4.x"):
 *   Only used as a last-resort regex fallback for non-standard annotation terms.
 *
 * Returns null if neither strategy yields a parseable version.
 */
export function parseServerVersion(metadataXml: string): FMServerVersion | null {
  if (!metadataXml || typeof metadataXml !== "string") return null;

  // Strategy 1a: canonical annotation term
  const annotationMatch = metadataXml.match(
    /Term\s*=\s*["']Org\.OData\.Core\.V1\.ProductVersion["'][^>]*String\s*=\s*["']([^"']+)["']/
  );
  if (annotationMatch) {
    const v = parseVersionString(annotationMatch[1]);
    if (v) return v;
  }

  // Strategy 1b: reversed attribute order
  const annotationMatchRev = metadataXml.match(
    /String\s*=\s*["']([^"']+)["'][^>]*Term\s*=\s*["']Org\.OData\.Core\.V1\.ProductVersion["']/
  );
  if (annotationMatchRev) {
    const v = parseVersionString(annotationMatchRev[1]);
    if (v) return v;
  }

  // Strategy 1c: FileMaker Server 26+ ServerVersion annotation (e.g. "OData Engine 26.0.1")
  const serverVersionMatch = metadataXml.match(
    /Term\s*=\s*["']ServerVersion["'][^>]*String\s*=\s*["']([^"']+)["']/i
  );
  if (serverVersionMatch) {
    const v = parseVersionString(serverVersionMatch[1]);
    if (v && v.major >= 17) return v;
  }

  // Strategy 1d: reversed attribute order for ServerVersion
  const serverVersionMatchRev = metadataXml.match(
    /String\s*=\s*["']([^"']+)["'][^>]*Term\s*=\s*["']ServerVersion["']/i
  );
  if (serverVersionMatchRev) {
    const v = parseVersionString(serverVersionMatchRev[1]);
    if (v && v.major >= 17) return v;
  }

  // Strategy 2: any annotation whose String value contains a 3-4 part FM version
  // (major >= 17, to avoid false-positives from OData spec "4.0")
  const genericAnnotationMatch = metadataXml.match(
    /Term\s*=\s*["'][^"']*Version[^"']*["'][^>]*String\s*=\s*["'][^"']*?(\d{2,}\.\d+\.\d+(?:\.\d+)?)[^"']*?["']/i
  );
  if (genericAnnotationMatch) {
    const v = parseVersionString(genericAnnotationMatch[1]);
    if (v && v.major >= 17) return v;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Comparison helpers
// ---------------------------------------------------------------------------

/**
 * Returns negative if a < b, 0 if equal, positive if a > b.
 */
export function compareVersions(a: FMServerVersion, b: FMServerVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/**
 * Returns true if the given server version meets the minimum required for
 * the named feature. Returns false when version is null (unknown).
 */
export function isFeatureSupported(
  version: FMServerVersion | null,
  feature: string
): boolean {
  if (!version) return false;
  const info = FM_FEATURE_MATRIX[feature];
  if (!info) return true; // unknown feature — don't block
  return compareVersions(version, info.minVersion) >= 0;
}

/**
 * Returns a one-line advisory string when the feature is not supported or the
 * version is unknown, or null when no notice is needed.
 */
export function featureWarning(
  version: FMServerVersion | null,
  feature: string
): string | null {
  const info = FM_FEATURE_MATRIX[feature];
  if (!info) return null;

  if (!version) {
    return (
      `[Compatibility] FM Server version could not be detected. ` +
      `'${feature}' requires FM Server ${info.minVersion.raw}+. ` +
      `Proceeding anyway — ${info.fallback}.`
    );
  }

  if (compareVersions(version, info.minVersion) < 0) {
    return (
      `[Compatibility] FM Server ${version.raw} does not support '${feature}' ` +
      `(requires ${info.minVersion.raw}+). ` +
      `${info.fallback}.`
    );
  }

  return null;
}

// ---------------------------------------------------------------------------
// Feature report (used by fm_odata_get_server_version)
// ---------------------------------------------------------------------------

export interface FeatureReport {
  supported: boolean;
  since: string;
  fallback?: string;
}

/**
 * Build the full feature-compatibility report for a given server version.
 * Suitable for embedding directly in tool output JSON.
 */
export function buildFeatureReport(
  version: FMServerVersion | null
): Record<string, FeatureReport> {
  const report: Record<string, FeatureReport> = {};
  for (const [key, info] of Object.entries(FM_FEATURE_MATRIX)) {
    const supported = isFeatureSupported(version, key);
    report[key] = {
      supported,
      since: info.minVersion.raw,
      ...(supported ? {} : { fallback: info.fallback }),
    };
  }
  return report;
}
