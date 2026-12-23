import { useEffect, useRef, useState } from "react";
import { MAX_FORMULA_LENGTH, type PropertyDef } from "@tn/core/contracts";
import { type FormulaAst, formulaFromDisplay, formulaToDisplay, parseFormula } from "@tn/core/domain";
import { ApiError } from "../../../../common/api/index.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import "./PropertyEditor.css";

/** The property ids a parsed formula reads. */
function refsOf(ast: FormulaAst): string[] {
  if (ast.k === "prop") return [ast.id];
  if (ast.k === "neg") return refsOf(ast.a);
  if (ast.k === "bin") return [...refsOf(ast.a), ...refsOf(ast.b)];
  return ast.k === "call" ? ast.args.flatMap(refsOf) : [];
}

/** Whether `ast` reads `self`, directly or through other formulas. The server rejects it without saying why. */
function readsItself(ast: FormulaAst, self: string, defs: readonly PropertyDef[]): boolean {
  const queue = refsOf(ast);
  const seen = new Set<string>();
  for (const id of queue) {
    if (id === self) return true;
    const def = defs.find((d) => d.id === id);
    if (def?.type === "formula" && !seen.has(id)) queue.push(...refsOf(parseFormula(def.config.expression)));
    seen.add(id);
  }
  return false;
}

export interface PropertyFormulaProps {
  def: Extract<PropertyDef, { type: "formula" }>;
  /** The collection's properties, to resolve the names a formula is written with. */
  defs: readonly PropertyDef[];
  /** Resolves once the server has accepted the config; rejects with its error. */
  onSave: (config: PropertyDef["config"]) => Promise<void>;
}

/**
 * The formula as its author writes it: `prop("Name")`. Names are turned into property ids on save; an unknown
 * name is shown inline and nothing is saved.
 */
export function PropertyFormula({ def, defs, onSave }: PropertyFormulaProps) {
  const display = (expression: string) => formulaToDisplay(expression, (id) => defs.find((d) => d.id === id)?.name);
  const [text, setText] = useState(() => display(def.config.expression));
  const [error, setError] = useState<string | null>(null);
  // Follow an outside change of the formula, but never overwrite what the user has typed.
  const [seen, setSeen] = useState(def.config.expression);
  // The value from before a send that is in flight or failed: the store returns to it when the server rejects,
  // and that rollback must not replace the typed formula.
  const [unsaved, setUnsaved] = useState<string | null>(null);
  if (seen !== def.config.expression) {
    setSeen(def.config.expression);
    if (def.config.expression !== unsaved && text === display(seen)) setText(display(def.config.expression));
  }
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The store raises a notice for every failed save; while this editor is open the error shows here instead.
  const send = async (expression: string) => {
    const before = new Set(databaseStore.getState().notices.map((n) => n.id));
    setUnsaved((held) => held ?? def.config.expression);
    try {
      await onSave({ formulaVersion: 1, expression });
      if (mounted.current) setUnsaved(null);
    } catch (e) {
      if (!mounted.current || !(e instanceof ApiError) || e.code !== "VALIDATION_FAILED") return;
      databaseStore.getState().notices.filter((n) => !before.has(n.id) && n.code === e.code).forEach((n) => databaseActions.dismissNotice(n.id));
      setError("That value was not accepted");
    }
  };

  const save = () => {
    try {
      const expression = formulaFromDisplay(text, (name) => defs.find((d) => d.name === name)?.id);
      if (expression.length > MAX_FORMULA_LENGTH) throw new Error(`A formula is at most ${MAX_FORMULA_LENGTH} characters`);
      if (readsItself(parseFormula(expression), def.id, defs)) throw new Error("A formula cannot reference itself");
      setError(null);
      void send(expression);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The formula is not valid");
    }
  };

  return (
    <div className="prop-editor__formula">
      <label className="prop-editor__label" htmlFor={`formula-${def.id}`}>
        Formula
      </label>
      <textarea id={`formula-${def.id}`} aria-label="Formula" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      {error !== null && (
        <div role="alert" className="prop-editor__error">
          {error}
        </div>
      )}
      <button type="button" onClick={save}>
        Save formula
      </button>
    </div>
  );
}
