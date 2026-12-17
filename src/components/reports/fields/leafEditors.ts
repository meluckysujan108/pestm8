import {
  AreaControl,
  AreasControl,
  ChecksControl,
  ChipsControl,
  DateControl,
  GpsControl,
  NumberControl,
  PhotosControl,
  RadioControl,
  SelectControl,
  SignatureControl,
  TextControl,
  TimeControl,
  ToggleControl,
} from './controls'
import { GalleryControl } from './PhotoGallery'
import { emptyAreas } from '#/lib/reportTemplates'
import type { CellDef, FieldDef, OptionSetKey } from '#/lib/reportTemplates'
import type { Id } from '../../../../convex/_generated/dataModel'
import type { Snippet } from '#/lib/reportTemplates/snippets'
import type { PresentContext } from '#/lib/reportTemplates/present'
import type { ComponentType } from 'react'

// Re-exported so `registry.ts` can register it for `cover` too without adding
// its own edge to `PhotoGallery`, which imports `EditorProps` back from there.
export { GalleryControl }

export type EditorCtx = {
  businessId: Id<'businesses'>
  reportId: Id<'reports'>
  /** The version of the form on screen: a signature is kept with it. */
  templateVersion?: number
  /**
   * The business's active members, for the `member` kind. Optional because the
   * builder gains it when the roster is threaded through; a control with no
   * roster says so rather than rendering an empty chooser.
   */
  roster?: Array<{
    id: string
    name: string
    /** Whether this writer may add them beside the technician: on the job,
     * or someone they could book (`reports.get`). Absent from an older
     * backend, which means yes. */
    addable?: boolean
  }>
  /**
   * The people beside the technician this `member` field names
   * (`<key>__also`, technicians.ts). Set only for the form's first member
   * field; the control then lists them under its own choice.
   */
  also?: {
    value: Array<string>
    set: (ids: Array<string>) => void
  }
  /**
   * The records the form prints from, so a `derived` row shows the client's
   * actual name rather than a description of where it will come from.
   */
  context?: PresentContext
  /**
   * Set for a cell inside a repeating row. Four answer lists stacked inside one
   * card is what made a single treatment row 42 checkbox rows on a phone, so a
   * cell always chooses through a sheet however short its list is.
   */
  inRow?: boolean
  /**
   * The handful of answers this business reaches for, by option-set key —
   * `optionSets.editable`'s `usual` flags, which a picker puts at the top.
   * Absent means no preference, which is where every business starts.
   */
  usual?: Partial<Record<OptionSetKey, Array<string>>>
  /**
   * Say that this member just reached for these answers, so the next picker on
   * the same list offers them first. Absent where nothing is listening — a
   * preview, a test — and a control must work without it.
   */
  remember?: (key: OptionSetKey, values: Array<string>) => void
  /**
   * The wording this business reuses in the long-answer boxes, and what a
   * phrases sheet does with it. Absent where nothing is listening — a preview,
   * a test — and the box still works as a plain textarea.
   */
  phrases?: {
    /** This question's saved phrases, in the order they should be offered. */
    forField: (fieldKey: string) => Array<Snippet>
    /** Rejects when the server refuses, so the sheet can say so. */
    save: (fieldKey: string, text: string) => Promise<unknown>
    /** Fire and forget: this orders a list, and nothing depends on it. */
    used: (id: string) => void
    remove: (id: string) => Promise<unknown>
  }
}

export type EditorProps<TField extends FieldDef = FieldDef> = {
  field: TField
  value: unknown
  /**
   * Pass a value, or a function of the previous value.
   *
   * The updater form exists because two changes in one tick both read the same
   * captured value and the second silently wins — a double-tapped "Add row"
   * adds one row, and two chips tapped together keep only the last. Every
   * stored value is JSON, so a function argument is unambiguously an updater.
   */
  onChange: (next: unknown) => void
  ctx: EditorCtx
}

/**
 * Resolves whatever `onChange` handed back against the current value.
 *
 * Every consumer of `onChange` must go through this. Missing it is silent and
 * nasty: the updater function itself gets stored as the field's value, and the
 * failure surfaces one render later as `.filter is not a function` somewhere
 * unrelated. That is exactly what happened to repeater cells, which are edited
 * through a second `onChange` that did not know about the updater form.
 */
export function applyUpdate(next: unknown, previous: unknown): unknown {
  return typeof next === 'function'
    ? (next as (current: unknown) => unknown)(previous)
    : next
}

export type FieldEditor<TField extends FieldDef = FieldDef> = {
  /**
   * True for multi-control groups, which need fieldset/legend. A <label> names
   * exactly one control — wrapping a group in one makes every button inside
   * inherit the whole group's text as its accessible name, so a screen reader
   * announces the entire checklist per button.
   */
  group: boolean
  /**
   * The value an untouched field starts at. Returning `undefined` keeps the key
   * out of the draft entirely, which is what photos need: they attach straight
   * to the report because `data` is replaced wholesale on every save
   * (convex/schema.ts:146).
   */
  seed: (field: TField) => unknown
  Control: ComponentType<EditorProps<TField>>
}

/**
 * Editors for every kind that can stand alone *and* sit inside a repeater cell.
 *
 * Split out from `registry.ts` for a structural reason, not a stylistic one:
 * the repeater control needs to resolve its cells' editors, and importing the
 * full registry created a cycle — `registry -> RepeaterGrid -> registry` — that
 * left `FIELD_EDITORS` half-initialised at module-eval time. Keeping the leaves
 * here breaks it, and enforces at the module level what `CellDef` asserts in
 * the types: a repeater cannot contain a repeater.
 *
 * Keyed by a positive list rather than `Exclude<FieldKind, 'repeater'>`.
 * `RepeaterGrid` resolves a cell's editor straight out of this object, so
 * anything present here is reachable as a repeater cell — and an exclusion
 * list would have silently demanded entries for every new kind, saying that a
 * static note or a cover photo belongs inside a treatment row.
 */
export type LeafFieldKind =
  CellDef['kind'] | 'areas' | 'photos' | 'gps' | 'signature' | 'gallery'

export const LEAF_EDITORS: {
  [K in LeafFieldKind]: FieldEditor<Extract<FieldDef, { kind: K }>>
} = {
  // Text-ish fields seed to '' so an untouched required field fails its own
  // .min(1) rule and reports the message written for it, rather than Zod's
  // "expected string, received undefined".
  text: { group: false, seed: () => '', Control: TextControl },
  area: { group: false, seed: () => '', Control: AreaControl },
  select: { group: false, seed: () => '', Control: SelectControl },
  chips: { group: true, seed: () => [], Control: ChipsControl },
  // Seeded so every row starts explicitly "inspected" rather than undefined,
  // which would read as an unanswered question.
  areas: {
    group: true,
    seed: (field) => emptyAreas(field.rows),
    Control: AreasControl,
  },
  photos: { group: true, seed: () => undefined, Control: PhotosControl },
  // Seeded absent, not `false`/0: an unanswered question must not look like a
  // deliberate "No" or a measured zero on a document someone signs.
  toggle: { group: true, seed: () => undefined, Control: ToggleControl },
  number: { group: false, seed: () => undefined, Control: NumberControl },
  radio: { group: true, seed: () => '', Control: RadioControl },
  date: {
    group: false,
    seed: (field) =>
      field.defaultToday ? new Date().toISOString().slice(0, 10) : '',
    Control: DateControl,
  },
  time: { group: false, seed: () => '', Control: TimeControl },
  // Locked items start ticked — they are what the document is, not answers.
  checks: {
    group: true,
    seed: (field) => [...(field.locked ?? [])],
    Control: ChecksControl,
  },
  gps: { group: true, seed: () => undefined, Control: GpsControl },
  // The drawn image lives in storage; `data` holds only `{ signedAt }`, and an
  // unsigned field holds nothing at all.
  signature: { group: true, seed: () => undefined, Control: SignatureControl },
  // Like photos: attaches straight to `reportPhotos`, never `data`.
  gallery: { group: true, seed: () => undefined, Control: GalleryControl },
}
