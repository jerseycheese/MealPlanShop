import { useState } from 'react';
import type { ExtraItem, ShoppingListItem } from '../../types';
import { rowKeys } from './shoppingItemKey';
import { pantryItemsToRestock } from './pantryStaples';
import { formatSalePrice } from './formatSalePrice';
import {
  buildReminderLines,
  formatShoppingListText,
  groupShoppingListRows,
  parseExtraItems,
  type ShoppingRow,
} from './formatShoppingListText';

interface ShoppingListProps {
  items: ShoppingListItem[];
  checkedKeys: Set<string>;
  onToggle: (keys: string[]) => void;
  mealPlanTotal: number;
  loyaltyProgram?: { label: string; modifier: string } | null;
  extras: ExtraItem[];
  onAddExtras: (names: string[]) => void;
  onRemoveExtra: (name: string) => void;
  onRestockPantry: (names: string[]) => void;
  remindersSupported: boolean;
  onSendToReminders: (
    lines: string[]
  ) => Promise<{ success: boolean; error?: string }>;
}

export function ShoppingList({
  items,
  checkedKeys,
  onToggle,
  mealPlanTotal,
  loyaltyProgram,
  extras,
  onAddExtras,
  onRemoveExtra,
  onRestockPantry,
  remindersSupported,
  onSendToReminders,
}: ShoppingListProps) {
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Meal-plan items and extras share the aisle sections, deduped the same way as
  // the copied text, so the rows, the count and the total all agree.
  const groups = groupShoppingListRows(items, extras);
  const rows = groups.flatMap((g) => g.rows);

  const saleCount = rows.filter(
    (r) => r.kind === 'meal' && r.item.onSale
  ).length;
  // Extras with a Gemini estimate fold into the total; uncosted ones (null) just
  // don't move it. Total = the meal-plan estimate plus whatever the extras add.
  const extrasTotal = rows.reduce(
    (sum, r) => sum + (r.kind === 'extra' ? (r.item.price ?? 0) : 0),
    0
  );
  const total = mealPlanTotal + extrasTotal;
  const totalItems = rows.length;
  const copyText = formatShoppingListText(items, extras);
  // De-duped, aisle-ordered lines for Apple Reminders, with an aisle divider row
  // before each group so the flat Standard list reads like sections.
  const reminderLines = buildReminderLines(items, extras);

  // Copy the whole list (meal items + extras) as plaintext so it pastes into
  // Reminders one-line-per-item. Clipboard API needs a secure context; localhost
  // counts, so this works for the local-first setup. Swallow failures and just
  // skip the confirmation rather than throwing at the user.
  const handleCopy = async () => {
    if (!copyText) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  // Push the list to Apple Reminders. App owns the fetch; this manages the
  // button feedback and surfaces the server's error inline — the macOS
  // Automation-permission message needs to stay readable, not flash past.
  const handleSendToReminders = async () => {
    if (sending || reminderLines.length === 0) return;
    setSending(true);
    setSendError(null);
    const result = await onSendToReminders(reminderLines);
    setSending(false);
    if (result.success) {
      setSent(true);
      window.setTimeout(() => setSent(false), 2000);
    } else {
      setSendError(result.error ?? "Couldn't send to Reminders.");
    }
  };

  const restockNames = pantryItemsToRestock(items, extras, checkedKeys);

  const handleAdd = () => {
    const names = parseExtraItems(draft);
    if (names.length === 0) return;
    onAddExtras(names);
    setDraft('');
  };

  const renderMealRow = (row: Extract<ShoppingRow, { kind: 'meal' }>) => {
    const { item } = row;
    const keys = rowKeys(row);
    const checked = keys.some((k) => checkedKeys.has(k));
    const classes = [
      'shopping-list__item',
      item.onSale ? 'shopping-list__item--sale' : '',
      checked ? 'shopping-list__item--checked' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <li key={keys[0]} className="shopping-list__item-row">
        <label className={classes}>
          <input
            type="checkbox"
            className="shopping-list__item-checkbox"
            checked={checked}
            onChange={() => onToggle(keys)}
          />
          <div className="shopping-list__item-info">
            <span className="shopping-list__item-name" title={item.name}>
              {item.name}
            </span>
            {item.requiresLoyaltyCard && loyaltyProgram && (
              <span
                className={`loyalty-chip loyalty-chip--${loyaltyProgram.modifier}`}
                aria-label={`Requires ${loyaltyProgram.label} loyalty card`}
              >
                {loyaltyProgram.label}
              </span>
            )}
            <span className="shopping-list__item-qty">{item.quantity}</span>
          </div>
          {item.onSale && item.salePrice != null && (
            <span className="shopping-list__price">
              {formatSalePrice(item.salePrice, item.unit)}
            </span>
          )}
        </label>
      </li>
    );
  };

  const renderExtraRow = (row: Extract<ShoppingRow, { kind: 'extra' }>) => {
    const ex = row.item;
    const keys = rowKeys(row);
    const checked = keys.some((k) => checkedKeys.has(k));
    const classes = [
      'shopping-list__item',
      checked ? 'shopping-list__item--checked' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <li
        key={keys[0]}
        className="shopping-list__item-row shopping-list__item-row--extra"
      >
        <label className={classes}>
          <input
            type="checkbox"
            className="shopping-list__item-checkbox"
            checked={checked}
            onChange={() => onToggle(keys)}
          />
          <div className="shopping-list__item-info">
            <span className="shopping-list__item-name" title={ex.name}>
              {ex.name}
            </span>
          </div>
          <span className="shopping-list__price shopping-list__price--extra">
            {ex.price != null ? `$${ex.price.toFixed(2)}` : '—'}
          </span>
        </label>
        <button
          type="button"
          className="shopping-list__extra-remove"
          onClick={() => onRemoveExtra(ex.name)}
          aria-label={`Remove ${ex.name}`}
        >
          ×
        </button>
      </li>
    );
  };

  return (
    <section className="shopping-list">
      <div className="shopping-list__header">
        <div className="shopping-list__heading">
          <h2 className="shopping-list__title">Shopping List</h2>
          <span className="shopping-list__count">
            {totalItems} items
            {saleCount > 0 && ` (${saleCount} on sale)`}
          </span>
          {mealPlanTotal > 0 && (
            <>
              <span className="shopping-list__totals">
                Meal plan ~${mealPlanTotal.toFixed(2)} · Listed items ~$
                {total.toFixed(2)}
              </span>
              <span className="shopping-list__totals-note">
                Planned meals plus extras you added — not a full-trip total.
              </span>
            </>
          )}
        </div>
        <div className="shopping-list__actions">
          <button
            type="button"
            className="shopping-list__copy"
            onClick={handleCopy}
            disabled={!copyText}
          >
            {copied ? 'Copied' : 'Copy list'}
          </button>
          {restockNames.length > 0 && (
            <button
              type="button"
              className="shopping-list__restock"
              onClick={() => onRestockPantry(restockNames)}
            >
              Done shopping: restock {restockNames.length} pantry{' '}
              {restockNames.length === 1 ? 'staple' : 'staples'}
            </button>
          )}
          {remindersSupported && (
            <button
              type="button"
              className="shopping-list__send-reminders"
              onClick={handleSendToReminders}
              disabled={sending || reminderLines.length === 0}
            >
              {sending ? 'Sending…' : sent ? 'Sent' : 'Send to Reminders'}
            </button>
          )}
        </div>
      </div>
      {sendError && (
        <p className="shopping-list__send-error" role="alert">
          {sendError}
        </p>
      )}

      <div className="shopping-list__grid">
        {groups.map(({ category, rows: categoryRows }) => (
          <div key={category} className="shopping-list__category">
            <h3 className="shopping-list__category-name">{category}</h3>
            <ul className="shopping-list__items">
              {categoryRows.map((row) =>
                row.kind === 'meal' ? renderMealRow(row) : renderExtraRow(row)
              )}
            </ul>
          </div>
        ))}
      </div>

      <div className="shopping-list__extra">
        <label
          className="shopping-list__extra-label"
          htmlFor="shopping-list-extra"
        >
          Add items (milk, paper towels — one per line)
        </label>
        <textarea
          id="shopping-list-extra"
          className="shopping-list__extra-input"
          rows={3}
          placeholder={'One per line, then Add — price and aisle are estimated'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="button"
          className="shopping-list__extra-add"
          onClick={handleAdd}
          disabled={!draft.trim()}
        >
          Add
        </button>
      </div>
    </section>
  );
}
