/**
 * The embedded browser's guests between the renderer and the main process.
 * Each project's page loads in a `<webview>` on its own persistent partition,
 * `persist:dbrowser-preview-<16 hex>`, where the hex is the start of the
 * sha256 of the project id. Main mints the names (hashing needs Node) and is
 * the only judge of which partitions may attach: its `will-attach-webview`
 * gate refuses any partition that is not a known project's, whatever the
 * renderer asks for.
 */

/** Persistent: a project's cookies and storage survive restarts. */
export const PREVIEW_PARTITION_PREFIX = 'persist:dbrowser-preview-'

/** How many hex characters of the sha256 of the project id name its partition. */
export const PREVIEW_PARTITION_HASH_LENGTH = 16

// The prefix holds no regular expression metacharacters.
const PREVIEW_PARTITION_PATTERN = new RegExp(
  `^${PREVIEW_PARTITION_PREFIX}[0-9a-f]{${PREVIEW_PARTITION_HASH_LENGTH}}$`
)

/**
 * Whether `value` has the shape of a dbrowser preview partition. A shape check
 * only: main still checks that the partition belongs to a known project.
 */
export function isPreviewPartition(value: unknown): value is string {
  return typeof value === 'string' && PREVIEW_PARTITION_PATTERN.test(value)
}

/**
 * The `webpreferences` attribute of every preview `<webview>`. Main forces the
 * same values (and more) in its `will-attach-webview` gate, so this string is
 * a declaration of intent, not the security boundary.
 *
 * Whitespace-free: Electron splits the attribute on `,` without trimming, so
 * a space would turn a key into an unknown one. Values are `true`/`false`;
 * `yes`/`no` would be read as truthy strings.
 */
export const PREVIEW_WEBVIEW_PREFERENCES =
  'sandbox=true,nodeIntegration=false,contextIsolation=true'
