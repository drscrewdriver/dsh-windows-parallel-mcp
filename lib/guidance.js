// guidance.js -- the operation guidance as a named system-prompt SECTION instead of a tool description.
//
// WHY. The tool description is the most expensive real estate this plugin owns: it is paid on every
// turn, it is bounded by scripts/check-description-budget.mjs, and inside the MCP projection it is
// capped by the CLIENT at 4,096 characters -- a cap this package cannot raise. Guidance that a caller
// needs (the four-level ladder, the gate names, the effect vocabulary, the refusal vocabulary) is
// therefore not a description-shaped problem: it belongs in a system-prompt section, which the host
// orders, scopes and never caps at any number of characters.
//
// WHAT THIS MODULE OWNS, and nothing else:
//   1. The single corpus (src/guidance/wpm-section.md), parsed into named parts so the CUA-conditional
//      wording and the auto-merge rule are composition, not two hand-maintained copies of the text.
//   2. `computer-use:wpm` registration. The name is NOT the host's (`computer-use:dsh-cua`): the host
//      throws on duplicate assembled section names (dsh-system-prompt assertDistinctSections), so
//      reusing it would break the OTHER plugin rather than override it.
//   3. The coexistence policy (`promptOverlay`), applied in the host's `system-prompt/assemble`
//      waterfall. Suppression is a FILTER over the assembly, never a `dispose()`: disposal leaves the
//      host's retirement sentence ("The earlier instructions from X no longer apply.") in the prompt,
//      which is an information leak dressed as an override.
//   4. The honest status: which overlay mode ran, whether the host actually offered the seam, and
//      whether `cua.*` tools were present in the last assembly.
import { readFileSync } from 'node:fs';

/**
 * @typedef {Record<string, string>} GuidanceParts
 * @typedef {{ cuaPresent?: 'true'|'false'|'unknown', omitLadder?: boolean }} ComposeOptions
 */

/** The section this plugin owns. Prefix `computer-use:` is the topic, not the host's name. */
export const GUIDANCE_SECTION_NAME = 'computer-use:wpm';

/** The single corpus. Shipped (package.json `files`) because it is read at apply() time. */
export const GUIDANCE_SOURCE_URL = new URL('../src/guidance/wpm-section.md', import.meta.url);

/**
 * Host section order to sit next to. Measured at dsh v0.3.0-rc.3: `SECTION_ORDERS.TOOL_COMPUTER_USE`
 * is 3000. The fallback is the measured constant, NOT a guess at a new position: a host that renamed
 * the order name still renders sections by ascending order, so +1 of the last known value keeps this
 * section adjacent to the computer-use topic instead of silently landing at the top of the prompt.
 */
const FALLBACK_ORDER = 3000;

/** Third-party sections this module is allowed to merge or suppress. */
const HOST_SECTION_PREFIX = 'computer-use:';

/** Host tools that expose the operable computer-use surface (legacy `cua.*` names also count). */
const CUA_TOOL_NAMES = new Set(['cua_run_code']);

/** Text that introduces a merged host section, so the model can tell whose words it is reading. */
const MERGE_HEADING = 'Host computer-use guidance, kept verbatim (the ladder above already covers';

/**
 * Parse the corpus into named parts (`@@part name` on its own line). An unknown or missing part stays
 * empty rather than throwing: a section that renders short is a small loss, a plugin that refuses to
 * activate is the worst failure mode available.
 * @param {string} source
 * @returns {GuidanceParts}
 */
export function parseGuidanceSource(source) {
  /** @type {GuidanceParts} */
  const parts = { head: '', ladder: '', body: '', cua: '', self: '' };
  /** @type {string|null} */
  let current = null;
  /** @type {string[]} */
  const buffer = [];
  const flush = () => {
    if (current !== null && current in parts) parts[current] = buffer.join('\n').trim();
    buffer.length = 0;
  };
  for (const line of String(source ?? '').split(/\r?\n/)) {
    const match = /^@@part\s+([A-Za-z0-9_-]+)\s*$/.exec(line);
    if (match) { flush(); current = match[1]; continue; }
    if (current !== null) buffer.push(line);
  }
  flush();
  return parts;
}

/** @type {GuidanceParts|null} */
let cachedParts = null;

/**
 * Read and parse the corpus once. A failed read degrades to empty parts, and says so.
 * @returns {GuidanceParts}
 */
export function loadGuidanceParts() {
  if (cachedParts) return cachedParts;
  try {
    cachedParts = parseGuidanceSource(readFileSync(GUIDANCE_SOURCE_URL, 'utf8'));
  } catch {
    cachedParts = { head: '', ladder: '', body: '', cua: '', self: '' };
  }
  return cachedParts;
}

/**
 * Compose the section text. Three inputs, no hidden state:
 *   - `cuaPresent`: 'true' | 'false' | 'unknown'. The conditional tail is the borrowed half of this
 *     design: ONE paragraph that says which tool is for looking and which for writing, instead of two
 *     static texts that contradict each other.
 *   - `omitLadder`: the merged case, where the host text already carries the ladder.
 * @param {GuidanceParts} parts
 * @param {ComposeOptions} [options]
 * @returns {string}
 */
export function composeSectionText(parts, options = {}) {
  const { cuaPresent = 'unknown', omitLadder = false } = options;
  const chunks = [parts.head];
  if (!omitLadder) chunks.push(parts.ladder);
  chunks.push(parts.body);
  chunks.push(cuaPresent === 'true' ? parts.cua : parts.self);
  return chunks.filter((chunk) => typeof chunk === 'string' && chunk.trim() !== '').join('\n\n');
}

const OVERLAY_MODES = ['auto', 'wpm', 'cua', 'off'];

/**
 * Normalise the `promptOverlay` setting. An unknown value falls back to `auto` here because the host
 * form can hand a free string to a schema that cannot enumerate it; `status` reports the mode that
 * actually ran, so the substitution is visible rather than silent.
 * @param {unknown} value
 * @returns {'auto'|'wpm'|'cua'|'off'}
 */
export function overlayMode(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return OVERLAY_MODES.includes(raw) ? /** @type {any} */ (raw) : 'auto';
}

/** Live, read-only-by-convention status of the installed overlay. `status` prints it. */
export const guidanceStatus = {
  mode: 'auto',
  /** Did the host offer the section seam at all? false => `promptOverlay=unsupported`. */
  sectionApi: false,
  /** Did the assemble seam exist? Without it the section is still added, but nothing is merged. */
  assembleSeam: false,
  /** 'true' | 'false' | 'unknown' -- presence of `cua.*` tools in the last assembly. */
  cuaPresent: 'unknown',
  /** Host sections merged away by the last assembly (0 when not merging). */
  merged: 0,
  /** Host sections suppressed by the last assembly (0 when not suppressing). */
  suppressed: 0,
};

/** Reset the live status. Exported for the unit test, which installs several contexts in one process. */
export function resetGuidanceStatus() {
  guidanceStatus.mode = 'auto';
  guidanceStatus.sectionApi = false;
  guidanceStatus.assembleSeam = false;
  guidanceStatus.cuaPresent = 'unknown';
  guidanceStatus.merged = 0;
  guidanceStatus.suppressed = 0;
}

/**
 * The line `status` prints for the prompt surface. Two facts, both of which are unobservable from a
 * successful call: which overlay mode is in force (and whether the host even offers the seam), and
 * whether `cua.*` was present the last time the prompt was assembled.
 * @param {Record<string, any>} [result] the structured result, when the engine supplied one
 * @returns {string[]}
 */
export function guidanceBits(result = {}) {
  const mode = typeof result.promptOverlay === 'string'
    ? result.promptOverlay
    : (guidanceStatus.mode === 'auto' || guidanceStatus.mode === 'wpm') && !guidanceStatus.sectionApi
      ? 'unsupported'
      : guidanceStatus.mode;
  const cua = typeof result.cuaPresent === 'string' ? result.cuaPresent : guidanceStatus.cuaPresent;
  return [`promptOverlay=${mode}`, `cuaPresent=${cua}`];
}

/**
 * Does this text already carry a disturbance ladder? Used to decide whether ours is a duplicate.
 * @param {string} text
 * @returns {boolean}
 */
function carriesLadder(text) {
  const value = String(text ?? '');
  const namedLevels = /\bLevel\s*1\b/i.test(value) && /\bLevel\s*4\b/i.test(value);
  const hasHostHeading = /(disturbance ladder|levels of disruption)/i.test(value);
  const ownShape = /\bworstLevel\b/.test(value) && /\bL1\b/.test(value) && /\bL4\b/.test(value);
  return (hasHostHeading && namedLevels) || ownShape;
}

/**
 * Does this tool name belong to the host's computer-use surface?
 * @param {unknown} name
 * @returns {boolean}
 */
function isCuaTool(name) {
  const value = String(name ?? '');
  return CUA_TOOL_NAMES.has(value) || /^cua[.:]/i.test(value);
}

/**
 * Apply the overlay to one assembly. Pure with respect to the assembly it is handed (mutated in
 * place, but nothing outside it changes) and total: an unexpected shape returns the assembly
 * untouched instead of throwing into the prompt pipeline.
 * @param {any} assembly
 * @param {{ parts: GuidanceParts, mode: 'auto'|'wpm', order: number }} config
 * @returns {any}
 */
export function applyOverlay(assembly, config) {
  /** @type {any[]|null} */
  const sections = Array.isArray(assembly?.sections) ? assembly.sections : null;
  if (!sections) return assembly;
  /** @type {any[]|null} */
  const tools = Array.isArray(assembly.tools) ? assembly.tools : null;
  /** @type {'true'|'false'|'unknown'} */
  const cuaPresent = tools === null ? 'unknown' : tools.some((tool) => isCuaTool(tool?.name)) ? 'true' : 'false';
  guidanceStatus.cuaPresent = cuaPresent;
  const hosts = sections.filter((entry) => typeof entry?.name === 'string'
    && entry.name.startsWith(HOST_SECTION_PREFIX) && entry.name !== GUIDANCE_SECTION_NAME);
  const own = sections.find((entry) => entry?.name === GUIDANCE_SECTION_NAME);
  const { parts, mode, order } = config;
  /** @type {Record<string, any>} */
  const base = { name: GUIDANCE_SECTION_NAME, order, interpolate: false };
  if (mode === 'wpm') {
    for (const entry of hosts) {
      const at = sections.indexOf(entry);
      if (at >= 0) sections.splice(at, 1);
    }
    guidanceStatus.suppressed = hosts.length;
    guidanceStatus.merged = 0;
    const text = composeSectionText(parts, { cuaPresent });
    if (own) own.text = text;
    else sections.push({ ...base, text });
    return assembly;
  }
  // auto: merge only when the host's own guidance is actually in this assembly.
  if (hosts.length === 0) {
    guidanceStatus.suppressed = 0;
    guidanceStatus.merged = 0;
    const text = composeSectionText(parts, { cuaPresent });
    if (own) own.text = text;
    else sections.push({ ...base, text });
    return assembly;
  }
  const hostText = hosts.map((entry) => String(entry.text ?? '')).filter((text) => text.trim() !== '').join('\n\n');
  const merged = [composeSectionText(parts, { cuaPresent, omitLadder: carriesLadder(hostText) }),
    MERGE_HEADING + ' the shared levels):', hostText].join('\n\n');
  for (const entry of hosts) {
    const at = sections.indexOf(entry);
    if (at >= 0) sections.splice(at, 1);
  }
  guidanceStatus.suppressed = 0;
  guidanceStatus.merged = hosts.length;
  if (own) own.text = merged;
  else sections.push({ ...base, text: merged });
  return assembly;
}

/**
 * Install the section and the coexistence hook. Returns what happened, because "the seam was absent"
 * is a state the caller has to be able to report rather than infer.
 * @param {any} ctx
 * @param {{ mode?: string, logger?: { warn?: Function, info?: Function } }} [options]
 * @returns {{ mode: 'auto'|'wpm'|'cua'|'off', sectionApi: boolean, assembleSeam: boolean }}
 */
export function installGuidance(ctx, options = {}) {
  const mode = overlayMode(options.mode);
  const logger = options.logger ?? console;
  resetGuidanceStatus();
  guidanceStatus.mode = mode;
  // `cua` and `off` both keep this plugin's words out of the prompt. They stay separate values because
  // they answer different questions: `cua` says the host's surface owns the topic, `off` says the
  // feature is not engaged. Both produce the same prompt, and both are reported as what they are.
  if (mode === 'cua' || mode === 'off') return { mode, sectionApi: false, assembleSeam: false };
  const parts = loadGuidanceParts();
  if (!parts.head) logger.warn?.('[wpm] guidance corpus missing or empty: no computer-use:wpm section was registered');
  /** @type {{ order: number }} */
  const placement = { order: FALLBACK_ORDER + 1 };
  /** @param {any} promptCtx */
  const register = (promptCtx) => {
    try {
      const service = promptCtx.systemPrompt;
      if (!service || typeof service.section !== 'function') return;
      if (typeof service.getSectionOrder === 'function') {
        try {
          const order = service.getSectionOrder('TOOL_COMPUTER_USE');
          if (typeof order === 'number' && Number.isFinite(order)) placement.order = order + 1;
        } catch {
          // A host that renamed or removed the order name still renders by ascending order; the
          // measured constant keeps this section next to the computer-use topic.
        }
      }
      service.section({
        name: GUIDANCE_SECTION_NAME,
        order: placement.order,
        text: composeSectionText(parts, { cuaPresent: 'unknown' }),
        interpolate: false,
      });
      guidanceStatus.sectionApi = true;
    } catch (error) {
      logger.warn?.('[wpm] systemPrompt.section refused: ' + (error instanceof Error ? error.message : String(error)));
    }
  };
  if (typeof ctx.inject === 'function') ctx.inject(['systemPrompt'], register);
  else register(ctx);
  if (typeof ctx.on === 'function' && guidanceStatus.sectionApi) {
    try {
      /** @type {(assembly: any, context: any, next?: () => Promise<any>) => Promise<any>} */
      const assembleHook = async (_assembly, _context, next) => {
        const assembly = typeof next === 'function' ? await next() : _assembly;
        return applyOverlay(assembly, { parts, mode: /** @type {any} */ (mode), order: placement.order });
      };
      ctx.on('system-prompt/assemble', assembleHook, { prepend: true });
      guidanceStatus.assembleSeam = true;
    } catch (error) {
      logger.warn?.('[wpm] system-prompt/assemble unavailable, guidance is additive only: '
        + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { mode, sectionApi: guidanceStatus.sectionApi, assembleSeam: guidanceStatus.assembleSeam };
}
