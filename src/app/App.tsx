import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  MealPlanResult,
  ShoppingListItem,
  ExtraItem,
  ScanProgress,
  MealType,
} from '../../types';
import { MEAL_TYPES } from '../../types';
import { MealCard } from './MealCard';
import { ShoppingList } from './ShoppingList';
import { UploadCircular } from './UploadCircular';
import { Preferences } from './Preferences';
import { StorePicker, type FlippMerchant } from './StorePicker';
import { PlanWithoutCircular } from './PlanWithoutCircular';
import { StoreCompare, type StoreComparisonView } from './StoreCompare';
import { ApiKeyEntry } from './ApiKeyEntry';
import { useDialog } from './useDialog';
import { WeekView } from './WeekView';
import { API } from './endpoints';
import { fetchJson, postAction } from './fetchJson';
import { formatValidThrough, isCircularExpired } from './formatValidThrough';
import { matchesPantryStaple } from './matchesPantryStaple';
import { applyStapleChanges, type StapleChanges } from './pantryStaples';
import { applyPriceEstimates, type PriceEstimate } from './applyPriceEstimates';
import { normalize } from '../../normalize';
import { submitMove, weekStatusMessage } from './weekMove';

const SAVED_HINT_DISMISS_MS = 3500;
const SCAN_PROGRESS_POLL_MS = 1500;
const MEAL_CARD_STAGGER_MS = 80;

const DAY_TAB_LABEL: Record<string, string> = {
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
  sunday: 'Sun',
};

function dayTabLabel(day: string): string {
  const key = day.trim().toLowerCase();
  return DAY_TAB_LABEL[key] ?? day.slice(0, 3);
}

type CircularMeta = {
  storeName: string | null;
  validThrough: string | null;
  itemCount: number;
};

function filterPantry(
  items: ShoppingListItem[],
  pantry: string[]
): ShoppingListItem[] {
  if (pantry.length === 0) return items;
  const needles = pantry.map((p) => p.trim()).filter((p) => p.length > 0);
  if (needles.length === 0) return items;
  return items.filter((item) => {
    return !needles.some((n) => matchesPantryStaple(item.name, n));
  });
}

const LOYALTY_PROGRAMS: ReadonlyArray<{
  match: readonly string[];
  label: string;
  modifier: string;
}> = [
  { match: ['food lion'], label: 'MVP', modifier: 'mvp' },
  { match: ['harris teeter'], label: 'VIC', modifier: 'vic' },
  { match: ['kroger'], label: 'Plus', modifier: 'plus' },
  { match: ['publix'], label: 'Plus', modifier: 'plus' },
  { match: ['safeway', 'albertsons'], label: 'Card', modifier: 'generic' },
  { match: ['shoprite'], label: 'Price Plus', modifier: 'plus' },
];

function loyaltyProgramFor(
  storeName: string | null
): { label: string; modifier: string } | null {
  if (!storeName) return null;
  const s = storeName.toLowerCase();
  const hit = LOYALTY_PROGRAMS.find((p) => p.match.some((m) => s.includes(m)));
  if (hit) return { label: hit.label, modifier: hit.modifier };
  return { label: 'Card', modifier: 'generic' };
}

function isMealPlanResult(value: unknown): value is MealPlanResult {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return Array.isArray(v.weekPlan) && Array.isArray(v.shoppingList);
}

function progressLabel(p: ScanProgress): string | null {
  switch (p.stage) {
    case 'preparing':
      return 'Preparing circular...';
    case 'scanning':
      return p.storeName
        ? `Scanning ${p.storeName} page ${p.page} of ${p.pages}...`
        : `Scanning page ${p.page} of ${p.pages}...`;
    case 'fetching':
      return `Fetching ${p.merchant} circular...`;
    case 'comparing':
      return `Comparing stores: ${p.merchant} (${p.index} of ${p.total})...`;
    case 'planning':
      return 'Building meal plan...';
    default:
      return null;
  }
}

export function App() {
  const [mealPlan, setMealPlan] = useState<MealPlanResult | null>(null);
  const [stale, setStale] = useState(false);
  const [selectedDay, setSelectedDay] = useState(0);
  const [expandedMeals, setExpandedMeals] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress>({
    stage: 'idle',
  });
  const [error, setError] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // null = status not yet known; gate the app on it so we don't flash the empty
  // state before learning whether a Gemini key is configured.
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [pdfSupported, setPdfSupported] = useState(true);
  const [remindersSupported, setRemindersSupported] = useState(true);
  const [showPrefs, setShowPrefs] = useState(false);
  const [savedHint, setSavedHint] = useState(false);
  const [pantryStaples, setPantryStaples] = useState<string[]>([]);
  const [checkedKeys, setCheckedKeys] = useState<Set<string>>(new Set());
  // Non-meal-plan items the user adds (milk, paper towels), each with a rough
  // Gemini price estimate. Plan-independent — they survive a regenerate — and
  // ride into the copied list and the list total.
  const [extras, setExtras] = useState<ExtraItem[]>([]);
  // Latest state for continuations that resume after an await: the render-time
  // snapshot they closed over would overwrite edits made while the request ran.
  const extrasRef = useRef(extras);
  extrasRef.current = extras;
  const checkedKeysRef = useRef(checkedKeys);
  checkedKeysRef.current = checkedKeys;
  const [circular, setCircular] = useState<CircularMeta | null>(null);
  const [swappingKey, setSwappingKey] = useState<string | null>(null);
  const [swapError, setSwapError] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const [showStorePicker, setShowStorePicker] = useState(false);
  const storePickerRef = useRef<HTMLDivElement>(null);
  const closeStorePicker = useCallback(() => setShowStorePicker(false), []);
  useDialog(storePickerRef, closeStorePicker, showStorePicker);
  const [comparison, setComparison] = useState<StoreComparisonView | null>(
    null
  );
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day');
  const [pickedUp, setPickedUp] = useState<{
    day: string;
    mealType: MealType;
  } | null>(null);
  const [movingPair, setMovingPair] = useState<{
    from: string;
    to: string;
    mealType: MealType;
  } | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveStatus, setMoveStatus] = useState<string | null>(null);

  // Monotonic counter to discard stale shopping-list-state PUT responses.
  // Without this, rapid toggles race: an older request resolving after a newer
  // one would revert (on failure) state that the newer one already replaced.
  const shoppingListPutSeq = useRef(0);
  const pantryStaplesSeq = useRef(0);

  const busy =
    generating || uploading || swappingKey !== null || movingPair !== null;
  const circularEnded = isCircularExpired(circular?.validThrough ?? null);

  const fetchCircular = useCallback(async () => {
    try {
      const data = await fetchJson<{
        exists?: boolean;
        storeName?: unknown;
        validThrough?: unknown;
        itemCount?: unknown;
      }>(API.circular);
      if (data.exists === false) {
        setCircular(null);
        return;
      }
      setCircular({
        storeName: typeof data.storeName === 'string' ? data.storeName : null,
        validThrough:
          typeof data.validThrough === 'string' ? data.validThrough : null,
        itemCount: typeof data.itemCount === 'number' ? data.itemCount : 0,
      });
    } catch {
      setCircular(null);
    }
  }, []);

  const fetchMealPlan = useCallback(async () => {
    // Any plan reload (regenerate, upload, swap, move) makes a past move's
    // "Moved the..." status stale; a move sets its own status after this runs.
    setMoveStatus(null);
    try {
      const data = await fetchJson<Record<string, unknown>>(API.mealPlan);
      if (data.exists === false) {
        setMealPlan(null);
        setStale(false);
        setCheckedKeys(new Set());
      } else {
        const { exists: _, stale: staleFlag, ...plan } = data;
        if (!isMealPlanResult(plan)) {
          throw new Error('meal-plan response failed validation');
        }
        const planResult = plan;
        setMealPlan(planResult);
        setStale(staleFlag === true);
        try {
          const state = await fetchJson<{
            planId?: unknown;
            checkedKeys?: unknown;
            extraItems?: unknown;
          }>(API.shoppingListState);
          if (
            planResult.planId &&
            state.planId === planResult.planId &&
            Array.isArray(state.checkedKeys)
          ) {
            setCheckedKeys(new Set(state.checkedKeys));
          } else {
            setCheckedKeys(new Set());
          }
          // Extra items aren't tied to a plan — keep them across regenerates.
          // The server returns canonical {name, price} objects.
          setExtras(
            Array.isArray(state.extraItems)
              ? (state.extraItems as unknown[]).flatMap((e) =>
                  e &&
                  typeof e === 'object' &&
                  typeof (e as ExtraItem).name === 'string'
                    ? [
                        {
                          name: (e as ExtraItem).name,
                          price:
                            typeof (e as ExtraItem).price === 'number'
                              ? (e as ExtraItem).price
                              : null,
                          category:
                            typeof (e as ExtraItem).category === 'string'
                              ? (e as ExtraItem).category
                              : 'other',
                        },
                      ]
                    : []
                )
              : []
          );
        } catch {
          setCheckedKeys(new Set());
        }
      }
      setError(null);
    } catch {
      setError('Failed to load meal plan');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    fetchMealPlan();
    fetchCircular();
  }, [fetchMealPlan, fetchCircular]);

  // Is a Gemini key configured? Drives the first-run gate. On a failed status
  // check, assume yes rather than trapping the user behind the gate — a real
  // missing key still surfaces as a readable error when they generate a plan.
  useEffect(() => {
    fetchJson<{ hasKey?: boolean }>(API.secretsStatus)
      .then((data) => setHasKey(!!data.hasKey))
      .catch(() => setHasKey(true));
  }, []);

  // What can this server do? poppler (pdftoppm) drives whether PDF upload is
  // offered; osascript on macOS drives whether Send-to-Reminders is shown. Fail
  // open — a failed check shouldn't hide a working feature, and the server still
  // guards each with a readable error.
  useEffect(() => {
    fetchJson<{ pdf?: boolean; reminders?: boolean }>(API.capabilities)
      .then((data) => {
        setPdfSupported(data.pdf !== false);
        setRemindersSupported(data.reminders !== false);
      })
      .catch(() => {
        setPdfSupported(true);
        setRemindersSupported(true);
      });
  }, []);

  useEffect(() => {
    fetchJson<{ preferences?: { pantryStaples?: unknown } }>(API.preferences)
      .then((data) => {
        if (!data?.preferences) {
          throw new Error('preferences response failed validation');
        }
        setPantryStaples(
          Array.isArray(data.preferences.pantryStaples)
            ? data.preferences.pantryStaples
            : []
        );
        setPrefsError(null);
      })
      .catch((err) => {
        if (import.meta.env.DEV) {
          console.error('Failed to load preferences', err);
        }
        setPrefsError("Couldn't load saved preferences — using defaults.");
      });
  }, []);

  useEffect(() => {
    if (!savedHint) return;
    const timer = window.setTimeout(
      () => setSavedHint(false),
      SAVED_HINT_DISMISS_MS
    );
    return () => window.clearTimeout(timer);
  }, [savedHint]);

  // Escape drops a picked-up meal (tap-to-move cancel).
  useEffect(() => {
    if (!pickedUp) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickedUp(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickedUp]);

  useEffect(() => {
    if (!uploading) {
      setScanProgress({ stage: 'idle' });
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(API.circularProgress);
        const data: ScanProgress = await res.json();
        if (!cancelled) setScanProgress(data);
      } catch {
        // poll failures are non-fatal
      }
    };
    poll();
    const interval = setInterval(poll, SCAN_PROGRESS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [uploading]);

  const handleRegenerate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const { ok, error } = await postAction(API.mealPlanGenerate);
      if (!ok) {
        setError(error || 'Generation failed');
      } else {
        await fetchMealPlan();
        setExpandedMeals(new Set());
        setSelectedDay(0);
      }
    } catch {
      setError('Failed to generate meal plan');
    } finally {
      setGenerating(false);
    }
  };

  const handleSwap = async (
    dayName: string,
    mealType: 'breakfast' | 'lunch' | 'dinner'
  ) => {
    const key = `${dayName}-${mealType}`;
    setSwappingKey(key);
    setSwapError(null);
    try {
      const { ok, error } = await postAction(API.mealPlanSwap, {
        day: dayName,
        mealType,
      });
      if (!ok) {
        setSwapError({ key, message: error || 'Swap failed' });
      } else {
        await fetchMealPlan();
      }
    } catch {
      setSwapError({ key, message: 'Failed to swap meal' });
    } finally {
      setSwappingKey(null);
    }
  };

  const doMove = async (
    from: { day: string; mealType: MealType },
    to: { day: string; mealType: MealType }
  ) => {
    if (from.day === to.day && from.mealType === to.mealType) {
      setPickedUp(null);
      return;
    }
    setMovingPair({ from: from.day, to: to.day, mealType: from.mealType });
    setMoveError(null);
    const { error, status } = await submitMove(
      from,
      to,
      (body) => postAction(API.mealPlanMove, body),
      fetchMealPlan
    );
    setMoveError(error);
    setMoveStatus(status);
    // A moved meal's `${day}-${type}` key no longer points at the same slot,
    // so reset Day-view expansion the same way generate/upload do.
    if (status) setExpandedMeals(new Set());
    setMovingPair(null);
    setPickedUp(null);
  };

  // Pick a meal up for moving. Cells render read-only when busy/stale, so this is
  // only reached when a move is actually allowed; the guard is belt-and-suspenders.
  const handleCellPick = (day: string, mealType: MealType) => {
    if (busy || stale) return;
    setMoveStatus(null);
    setPickedUp({ day, mealType });
  };

  // Tap / click / keyboard: pick up, drop on a valid same-type target, or cancel.
  const handleCellActivate = (day: string, mealType: MealType) => {
    if (busy || stale) return;
    if (!pickedUp) {
      const meal = mealPlan?.weekPlan.find((d) => d.day === day)?.[mealType];
      if (meal) {
        setMoveStatus(null);
        setPickedUp({ day, mealType });
      }
      return;
    }
    if (pickedUp.day === day && pickedUp.mealType === mealType) {
      setPickedUp(null); // tapped the picked meal again -> cancel
      return;
    }
    if (pickedUp.mealType === mealType) {
      doMove(pickedUp, { day, mealType }); // same type, different day -> move/swap
    }
    // different meal type -> not a valid target, ignore
  };

  // Native drag dropped on a cell — source is whatever we picked up on dragstart.
  const handleCellDrop = (day: string, mealType: MealType) => {
    if (!pickedUp) return;
    if (pickedUp.mealType === mealType && pickedUp.day !== day) {
      doMove(pickedUp, { day, mealType });
    }
  };

  // A new plan landed (new circular, store switch, or prefs-only plan): reload
  // both and reset the view to the first day with nothing expanded.
  const afterNewPlan = async () => {
    await fetchMealPlan();
    await fetchCircular();
    setExpandedMeals(new Set());
    setSelectedDay(0);
  };

  const handleFlippFetch = async (m: FlippMerchant) => {
    setShowStorePicker(false);
    setComparison(null);
    setUploading(true);
    setError(null);
    try {
      const { ok, error } = await postAction(API.circularFlippFetch, {
        flyerId: m.flyerId,
        merchantName: m.name,
        validThrough: m.validTo,
      });
      if (!ok) {
        setError(error || 'Fetch failed');
      } else {
        await afterNewPlan();
      }
    } catch {
      setError('Failed to fetch circular');
    } finally {
      setUploading(false);
    }
  };

  // Reuses the uploading flag so the progress poller shows which store is
  // being planned.
  const handleCompare = async (includeAll: boolean) => {
    setShowStorePicker(false);
    setComparison(null);
    setUploading(true);
    setError(null);
    try {
      const { ok, data, error } = await postAction<StoreComparisonView>(
        API.circularCompare,
        { includeAll }
      );
      if (!ok) {
        setError(error || 'Compare failed');
      } else {
        setComparison({ ranked: data.ranked, skipped: data.skipped });
      }
    } catch {
      setError('Failed to compare stores');
    } finally {
      setUploading(false);
    }
  };

  const handleUseComparedStore = async (flyerId: number) => {
    setGenerating(true);
    setError(null);
    try {
      const { ok, error } = await postAction(API.circularCompareUse, {
        flyerId,
      });
      if (!ok) {
        setError(error || 'Could not switch stores');
      } else {
        setComparison(null);
        await afterNewPlan();
      }
    } catch {
      setError('Could not switch stores');
    } finally {
      setGenerating(false);
    }
  };

  const handleUpload = async (file: File) => {
    setComparison(null);
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('circular', file);
      const { ok, error } = await postAction(API.circularUpload, formData);
      if (!ok) {
        setError(error || 'Upload failed');
      } else {
        await afterNewPlan();
      }
    } catch {
      setError('Failed to upload circular');
    } finally {
      setUploading(false);
    }
  };

  const handlePlanWithoutCircular = async (storeName: string) => {
    setShowStorePicker(false);
    setGenerating(true);
    setError(null);
    try {
      const { ok, error } = await postAction(API.mealPlanGenerateNoCircular, {
        storeName: storeName.trim() || null,
      });
      if (!ok) {
        setError(error || 'Generation failed');
      } else {
        await afterNewPlan();
      }
    } catch {
      setError('Failed to generate meal plan from preferences');
    } finally {
      setGenerating(false);
    }
  };

  // A row can answer to more than one key (see rowKeys): unchecking clears all of
  // them, checking writes the first.
  const toggleChecked = (keys: string[]) => {
    if (!mealPlan?.planId) return;
    const planId = mealPlan.planId;
    const next = new Set(checkedKeys);
    if (keys.some((key) => next.has(key))) {
      keys.forEach((key) => next.delete(key));
    } else {
      next.add(keys[0]);
    }
    setCheckedKeys(next);

    const seq = ++shoppingListPutSeq.current;
    const snapshot = [...next];
    // Every write carries the full state (checked + extras) so the two paths
    // can't clobber each other — last write wins with everything intact.
    fetch(API.shoppingListState, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId,
        checkedKeys: snapshot,
        extraItems: extras,
      }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      })
      .catch(() => {
        // Only revert if this is still the latest in-flight request. A newer
        // toggle reflects the user's current intent; reverting an older one
        // would clobber it.
        if (seq !== shoppingListPutSeq.current) return;
        setCheckedKeys((current) => {
          const reverted = new Set(current);
          for (const key of keys) {
            if (checkedKeys.has(key)) reverted.add(key);
            else reverted.delete(key);
          }
          return reverted;
        });
      });
  };

  // Persist extras (alongside the current checks) to the server. Best-effort
  // fire-and-forget: a dropped save just means re-adding, so no revert needed.
  const persistExtras = (nextExtras: ExtraItem[]) => {
    if (!mealPlan?.planId) return;
    fetch(API.shoppingListState, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planId: mealPlan.planId,
        checkedKeys: [...checkedKeysRef.current],
        extraItems: nextExtras,
      }),
    }).catch(() => {
      /* best-effort */
    });
  };

  // Ask the server to drop/add pantry staples (one shared path for both
  // directions), then mirror the result: the staples that filter the list and
  // whether the plan is now stale. Resolves to the server's staples plus any added
  // names it skipped as too long, or the server's error if the call failed. Each
  // response is a full snapshot, so only the latest request applies its result —
  // an older one landing late must not restore a dropped staple.
  const syncPantryStaples = async (
    changes: StapleChanges
  ): Promise<
    | { ok: true; pantryStaples: string[]; skipped: string[] }
    | { ok: false; error: string }
  > => {
    const seq = ++pantryStaplesSeq.current;
    try {
      const { ok, data, error } = await postAction<{
        pantryStaples: string[];
        skipped?: string[];
        stale: boolean;
      }>(API.pantryStaples, changes);
      if (!ok) {
        return { ok: false, error: error || 'Could not update pantry staples' };
      }
      if (seq === pantryStaplesSeq.current) {
        setPantryStaples(data.pantryStaples);
        if (mealPlan) setStale(data.stale);
      }
      return {
        ok: true,
        pantryStaples: data.pantryStaples,
        skipped: data.skipped ?? [],
      };
    } catch {
      return { ok: false, error: 'Could not update pantry staples' };
    }
  };

  // Add typed names as extra rows immediately (price null), deduped against the
  // meal-plan items, the existing extras, and within the batch, then fold in
  // Gemini price estimates as they return — so a missing key or slow estimate
  // never blocks the add.
  const addExtras = async (names: string[]) => {
    // Seed the dedupe set with the visible meal-plan item names too, not just the
    // existing extras — otherwise an extra that duplicates a meal ingredient slips
    // in and shows up twice (the cumin/soy-sauce double-listing). Pantry-filtered
    // to match what's on screen; normalize matches the shared list builder.
    //
    // Typing an item means the user is out of it, so any pantry staple it matches
    // is dropped first. Dedupe against the staples the server confirms: a meal row
    // the staple was hiding reappears, and the typed name then dedupes against it
    // instead of listing twice. If the drop fails the row stays hidden, so dedupe
    // against the staples as they were and the typed item is still added.
    const dropsStaple =
      applyStapleChanges(pantryStaples, { dropMatching: names }).length !==
      pantryStaples.length;
    const synced = dropsStaple
      ? await syncPantryStaples({ dropMatching: names })
      : null;
    const staples = synced?.ok ? synced.pantryStaples : pantryStaples;
    const mealItemNames = filterPantry(
      mealPlan?.shoppingList ?? [],
      staples
    ).map((i) => normalize(i.name));
    const have = new Set([
      ...mealItemNames,
      ...extrasRef.current.map((e) => normalize(e.name)),
    ]);
    const toAdd: ExtraItem[] = [];
    for (const raw of names) {
      const name = raw.trim();
      const key = normalize(name);
      if (!name || have.has(key)) continue;
      have.add(key);
      toAdd.push({ name, price: null, category: 'other' });
    }
    if (toAdd.length === 0) return;
    const nextExtras = [...extrasRef.current, ...toAdd];
    setExtras(nextExtras);
    persistExtras(nextExtras);

    fetch(API.extraItemsEstimate, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names: toAdd.map((e) => e.name) }),
    })
      .then((res) =>
        res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))
      )
      .then((data: { prices?: PriceEstimate[] }) => {
        // Merge into the list as it is now: the user may have added or removed
        // rows while this estimate was pending. Update the ref too, so a second
        // estimate landing before the next render builds on this one.
        const merged = applyPriceEstimates(extrasRef.current, data.prices);
        extrasRef.current = merged;
        setExtras(merged);
        persistExtras(merged);
      })
      .catch(() => {
        /* no key or estimate failed — leave the new rows uncosted */
      });
  };

  // End of trip: fold the checked pantry items into pantryStaples in one write
  // (never per checkbox, which would flag the plan stale mid-shop). They're
  // staples now, so any matching extras leave the list. Names the server skipped
  // as too long aren't staples, so their extras stay.
  const restockPantry = async (names: string[]) => {
    setError(null);
    const synced = await syncPantryStaples({ add: names });
    if (!synced.ok) {
      setError(synced.error);
      return;
    }
    if (synced.skipped.length > 0) {
      setError(
        `Too long to save as a pantry staple: ${synced.skipped.join(', ')}`
      );
    }
    const skipped = new Set(synced.skipped.map(normalize));
    const bought = new Set(
      names.map(normalize).filter((name) => !skipped.has(name))
    );
    const current = extrasRef.current;
    const nextExtras = current.filter((e) => !bought.has(normalize(e.name)));
    if (nextExtras.length === current.length) return;
    setExtras(nextExtras);
    persistExtras(nextExtras);
  };

  const removeExtra = (name: string) => {
    const nextExtras = extras.filter(
      (e) => normalize(e.name) !== normalize(name)
    );
    setExtras(nextExtras);
    persistExtras(nextExtras);
  };

  // Push the current shopping list to Apple Reminders through the server (which
  // shells out to osascript). Returns a plain result so ShoppingList can show the
  // macOS Automation-permission message inline rather than as a transient label.
  const pushToReminders = async (
    lines: string[]
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const { ok, error } = await postAction(API.reminders, { items: lines });
      return ok
        ? { success: true }
        : { success: false, error: error || "Couldn't send to Reminders." };
    } catch {
      return {
        success: false,
        error: "Couldn't reach the server to send to Reminders.",
      };
    }
  };

  const toggleMeal = (key: string) => {
    setExpandedMeals((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  if (!loaded || hasKey === null) {
    return (
      <div className="app">
        <div className="loading-state">Loading...</div>
      </div>
    );
  }

  // First-run gate: no Gemini key anywhere (data dir or .env), so nothing the app
  // does can work yet. Ask for one before showing the planner.
  if (!hasKey) {
    return (
      <div className="app">
        <header className="header">
          <h1 className="header__title">MealPlanShop</h1>
        </header>
        <div className="api-key-gate">
          <h2 className="api-key-gate__title">Add your Gemini API key</h2>
          <p className="api-key-gate__text">
            MealPlanShop uses Google's Gemini to read circulars and build your
            meal plans. Paste a free key to get started — it stays on this
            machine.
          </p>
          <ApiKeyEntry onChange={setHasKey} />
        </div>
      </div>
    );
  }

  const day = mealPlan?.weekPlan[selectedDay];
  const busyLabel = uploading
    ? (progressLabel(scanProgress) ?? 'Scanning circular...')
    : generating
      ? 'Generating...'
      : null;
  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">MealPlanShop</h1>
        <div className="header__actions">
          <button
            className="header__prefs"
            onClick={() => setShowPrefs(true)}
            disabled={busy}
          >
            Preferences
          </button>
          {mealPlan && (
            <>
              <button
                className="header__change-store"
                onClick={() => setShowStorePicker(true)}
                disabled={busy}
                type="button"
              >
                Change store
              </button>
              <UploadCircular
                variant="header"
                onFile={handleUpload}
                disabled={busy}
                pdfSupported={pdfSupported}
              />
            </>
          )}
        </div>
      </header>

      {showPrefs && (
        <Preferences
          canRegenerate={!!mealPlan}
          onClose={() => setShowPrefs(false)}
          onSaved={(prefs, opts) => {
            setPantryStaples(prefs.pantryStaples);
            setShowPrefs(false);
            if (opts?.regenerate) {
              handleRegenerate();
            } else {
              setSavedHint(true);
              if (mealPlan) {
                // Optimistically mark stale so Swap is blocked during the
                // refetch window. The GET response will clear the flag if
                // the new prefs still match the saved plan's fingerprint.
                setStale(true);
                fetchMealPlan();
              }
            }
          }}
        />
      )}

      {showStorePicker && (
        <div
          className="store-picker-modal__backdrop"
          onClick={closeStorePicker}
        >
          <div
            ref={storePickerRef}
            className="store-picker-modal__dialog"
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-label="Change store"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="store-picker-modal__close"
              onClick={closeStorePicker}
              aria-label="Close"
            >
              ×
            </button>
            <StorePicker
              onFetch={handleFlippFetch}
              onCompare={handleCompare}
              onUploadFile={handleUpload}
              disabled={busy}
              pdfSupported={pdfSupported}
            />
            <div className="empty-state__divider" role="separator">
              <span className="empty-state__divider-text">or</span>
            </div>
            <PlanWithoutCircular
              onSubmit={handlePlanWithoutCircular}
              disabled={busy}
            />
          </div>
        </div>
      )}

      {savedHint && (
        <div className="saved-hint">
          Preferences saved. They'll apply on the next regenerate.
        </div>
      )}

      {error && <div className="error-banner">{error}</div>}
      {prefsError && <div className="error-banner">{prefsError}</div>}

      {mealPlan &&
        circular &&
        (circular.storeName || circular.validThrough) && (
          <div
            className={`circular-banner${circularEnded ? ' circular-banner--ended' : ''}`}
          >
            {circular.storeName && (
              <span className="circular-banner__store">
                {circular.storeName}
              </span>
            )}
            {circular.validThrough && (
              <span className="circular-banner__dates">
                {circularEnded ? 'Circular ended' : 'Valid through'}{' '}
                {formatValidThrough(circular.validThrough)}
                {circularEnded && ', so these sale prices may be gone'}
              </span>
            )}
            {circularEnded && (
              <button
                className="circular-banner__cta"
                onClick={() => setShowStorePicker(true)}
                disabled={busy}
                type="button"
              >
                Pick this week's deals
              </button>
            )}
            {mealPlan?.shoppingList.some((i) => i.requiresLoyaltyCard) && (
              <span className="circular-banner__loyalty">
                Some prices require a loyalty card
              </span>
            )}
          </div>
        )}

      {comparison && (
        <StoreCompare
          comparison={comparison}
          onUse={handleUseComparedStore}
          onDismiss={() => setComparison(null)}
          disabled={busy}
        />
      )}

      {busyLabel && (
        <div className="processing-banner">
          {busyLabel}{' '}
          {!mealPlan && (
            <span className="processing-banner__hint">
              Multi-page PDFs can take several minutes.
            </span>
          )}
        </div>
      )}

      <main className="app__main">
        {!mealPlan ? (
          <div className="empty-state">
            <h2 className="empty-state__title">No meal plan yet</h2>
            <p className="empty-state__text">
              Pick your store's weekly circular and we'll build a meal plan
              around the deals.
            </p>
            <div className="empty-state__picker">
              <StorePicker
                onFetch={handleFlippFetch}
                onCompare={handleCompare}
                onUploadFile={handleUpload}
                disabled={busy}
                pdfSupported={pdfSupported}
              />
            </div>
            <div className="empty-state__divider" role="separator">
              <span className="empty-state__divider-text">or</span>
            </div>
            <PlanWithoutCircular
              onSubmit={handlePlanWithoutCircular}
              disabled={busy}
            />
          </div>
        ) : (
          <>
            {stale && !generating && (
              <div className="meal-plan-stale-banner" role="status">
                <span className="meal-plan-stale-banner__text">
                  Your preferences changed since this plan was generated.
                </span>
                <button
                  className="meal-plan-stale-banner__cta"
                  onClick={handleRegenerate}
                  disabled={busy}
                >
                  Regenerate to apply
                </button>
              </div>
            )}

            <div
              className="view-toggle"
              role="group"
              aria-label="Choose plan layout"
            >
              <button
                type="button"
                className={`view-toggle__btn ${viewMode === 'day' ? 'view-toggle__btn--active' : ''}`}
                aria-pressed={viewMode === 'day'}
                onClick={() => {
                  setViewMode('day');
                  setPickedUp(null);
                }}
              >
                Day
              </button>
              <button
                type="button"
                className={`view-toggle__btn ${viewMode === 'week' ? 'view-toggle__btn--active' : ''}`}
                aria-pressed={viewMode === 'week'}
                onClick={() => setViewMode('week')}
              >
                Week
              </button>
            </div>

            {viewMode === 'day' ? (
              <>
                <nav className="day-tabs">
                  {mealPlan.weekPlan.map((d, i) => (
                    <button
                      key={d.day}
                      className={`day-tabs__tab ${i === selectedDay ? 'day-tabs__tab--active' : ''}`}
                      onClick={() => setSelectedDay(i)}
                    >
                      {dayTabLabel(d.day)}
                    </button>
                  ))}
                </nav>

                {day && (
                  <div className="day-view">
                    <h2 className="day-view__title">{day.day}</h2>
                    {MEAL_TYPES.flatMap((type, i) => {
                      const meal = day[type];
                      if (!meal) return [];
                      const key = `${day.day}-${type}`;
                      const isSwapping = swappingKey === key;
                      return (
                        <MealCard
                          key={key}
                          meal={meal}
                          type={type.charAt(0).toUpperCase() + type.slice(1)}
                          expanded={expandedMeals.has(key)}
                          onToggle={() => toggleMeal(key)}
                          animationDelay={i * MEAL_CARD_STAGGER_MS}
                          onSwap={() => handleSwap(day.day, type)}
                          swapping={isSwapping}
                          swapDisabled={(busy && !isSwapping) || stale}
                          swapDisabledReason={
                            stale
                              ? 'Regenerate first to apply preference changes'
                              : null
                          }
                          swapError={
                            swapError?.key === key ? swapError.message : null
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <WeekView
                weekPlan={mealPlan.weekPlan}
                pickedUp={pickedUp}
                movingPair={movingPair}
                interactionDisabled={busy || stale}
                statusMessage={weekStatusMessage(
                  movingPair,
                  pickedUp,
                  moveStatus
                )}
                moveError={moveError}
                onCellActivate={handleCellActivate}
                onCellPick={handleCellPick}
                onCellDrop={handleCellDrop}
                onCellDragEnd={() => setPickedUp(null)}
              />
            )}

            <ShoppingList
              items={filterPantry(mealPlan.shoppingList, pantryStaples)}
              checkedKeys={checkedKeys}
              onToggle={toggleChecked}
              mealPlanTotal={mealPlan.weekPlan
                .flatMap((d) => MEAL_TYPES.map((t) => d[t]?.estimatedCost ?? 0))
                .reduce((a, b) => a + b, 0)}
              loyaltyProgram={loyaltyProgramFor(circular?.storeName ?? null)}
              extras={extras}
              onAddExtras={addExtras}
              onRemoveExtra={removeExtra}
              onRestockPantry={restockPantry}
              remindersSupported={remindersSupported}
              onSendToReminders={pushToReminders}
            />
          </>
        )}
      </main>
    </div>
  );
}
