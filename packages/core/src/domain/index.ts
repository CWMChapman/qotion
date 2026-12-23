// @tn/core/domain — pure, framework-free domain behaviour. Explicit named exports only.

export { splitCalloutIcon } from "./callout-icon.ts";

export {
  type FlatBlock,
  type FlatRun,
  type FlatRunKind,
  type YPosition,
  type YXmlLike,
  flattenBlocks,
  fromOffset,
  quoteForDisplay,
  toOffset,
  truncateQuote,
} from "./comments/block-text.ts";
export {
  type HealBlock,
  type HealInput,
  type HealPoint,
  type HealResult,
  findHealTarget,
  healNeighbourhood,
} from "./comments/heal-rule.ts";

export {
  type ClockTime,
  type DayContext,
  type DayKey,
  type QueryContext,
  addDays,
  addMonths,
  dateValueDay,
  dayKeyInZone,
  formatDate,
  formatDateShort,
  formatTypedTime,
  monthName,
  parseTypedDate,
  parseTypedTime,
  relativeRange,
  resolveRelative,
  wallClock,
  weekdayOf,
  zonedInstant,
} from "./dates/index.ts";

export {
  AGENT_DENIED_ACTIONS,
  type AccessFacts,
  type Action,
  type Actor,
  WORKSPACE_ROLE_RANK,
  assignableInviteRoles,
  can,
  canSetRole,
  teamJoinOutcome,
} from "./permissions/index.ts";

export { keyBetween, keysBetween } from "./position/index.ts";

export {
  FORMULA_LIMITS,
  type FormulaAst,
  type FormulaBinOp,
  FormulaError,
  type FormulaErrorCode,
  type FormulaFn,
  type FormulaInput,
  type FormulaLimits,
  type FormulaVal,
  evaluateFormula,
  formulaFromDisplay,
  formulaToDisplay,
  parseFormula,
} from "./formula/index.ts";

export {
  coerceValue,
  coerceValueWith,
  compareValues,
  findOption,
  groupedOptions,
  pickedOptions,
  type OptionGroup,
  formatValue,
  isEmptyValue,
  optionsOf,
  parseNumberInput,
  plainText,
  richTextFromPlain,
  statusDefaults,
  statusGroupOf,
  textFromValue,
  filesOf,
  filesText,
  peopleOf,
  peopleText,
  relatedOf,
  relatedText,
  computeRollup,
  rollupFunctionsFor,
  isRollupValue,
  rollupPlain,
  type ValueContext,
} from "./properties/index.ts";

export {
  type Group,
  type QueryRow,
  type QuickFilterState,
  type RunQueryOptions,
  type Schema,
  defaultsFromFilter,
  describeFilter,
  getValue,
  GROUPABLE_TYPES, groupRows,
  isStaleOptionRule,
  isOrphanFilter,
  liveViewConfig,
  matchesFilter,
  matchesSearch,
  quickFiltersToGroup,
  runQuery,
  schemaOf,
  sortRows,
} from "./query/index.ts";
