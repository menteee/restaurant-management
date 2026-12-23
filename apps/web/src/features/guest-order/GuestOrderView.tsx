import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  QrCode,
  Receipt,
  Search,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { computeTaxMinor, formatMoney } from '@rms/shared';
import type { Bill, DietaryTag, MenuItem, Payment, PaymentProvider } from '@rms/shared';
import { Button, Card, EmptyState, StatusBadge, SurfaceHeader } from '@rms/ui';
import { api } from '../../lib/api';
import type { SnapshotResponse } from '../../lib/api';
import { RaiseRequestPanel } from '../raise-request/RaiseRequestPanel';

interface CartLine {
  key: string;
  menuItem: MenuItem;
  quantity: number;
  selectedModifiers: Array<{ groupId: string; optionId: string; label: string; priceDeltaMinor: number }>;
  specialInstructions: string;
}

const DIET_FILTERS: Array<{ id: 'ALL' | DietaryTag; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'VEG', label: 'Veg' },
  { id: 'VEGAN', label: 'Vegan' },
  { id: 'GLUTEN_FREE', label: 'Gluten-Free' },
  { id: 'SPICY', label: 'Spicy' },
];

export function GuestOrderView({
  snapshot,
  selectedTableId,
  onSelectTableId,
  onNotify,
  onRefresh,
}: {
  snapshot: SnapshotResponse;
  selectedTableId: string;
  onSelectTableId: (id: string) => void;
  onNotify: (msg: string, tone?: 'default' | 'success' | 'danger') => void;
  onRefresh: () => void;
}) {
  const [categoryId, setCategoryId] = useState<string>('ALL');
  const [dietFilter, setDietFilter] = useState<'ALL' | DietaryTag>('ALL');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderNotes, setOrderNotes] = useState('');
  const [placing, setPlacing] = useState(false);

  const [modifierItem, setModifierItem] = useState<MenuItem | null>(null);
  const [modDraft, setModDraft] = useState<Record<string, string>>({});
  const [modNote, setModNote] = useState('');

  const [billModal, setBillModal] = useState<{ bill: Bill; payments: Payment[] } | null>(null);
  const [tipMinor, setTipMinor] = useState(0);
  const [payProvider, setPayProvider] = useState<PaymentProvider>('UPI_QR');
  const [pendingUpiPayment, setPendingUpiPayment] = useState<Payment | null>(null);

  const activeTable =
    snapshot.tables.find((t) => t.id === selectedTableId) ?? snapshot.tables[0];

  useEffect(() => {
    if (!selectedTableId && snapshot.tables[0]) {
      onSelectTableId(snapshot.tables[0].id);
    }
  }, [selectedTableId, snapshot.tables, onSelectTableId]);

  const filteredItems = useMemo(() => {
    return snapshot.menuItems.filter((item) => {
      if (categoryId !== 'ALL' && item.categoryId !== categoryId) return false;
      if (dietFilter !== 'ALL' && !item.dietaryTags.includes(dietFilter)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (!item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [snapshot.menuItems, categoryId, dietFilter, search]);

  const tableOrders = useMemo(
    () =>
      snapshot.orders.filter(
        (o) => o.tableId === activeTable?.id && o.status !== 'CANCELLED',
      ),
    [snapshot.orders, activeTable?.id],
  );

  const tableRequests = useMemo(
    () =>
      snapshot.requests.filter(
        (r) => r.tableId === activeTable?.id && r.status !== 'RESOLVED' && r.status !== 'CANCELLED',
      ),
    [snapshot.requests, activeTable?.id],
  );

  const cartSubtotal = cart.reduce((sum, line) => {
    const modDelta = line.selectedModifiers.reduce((m, x) => m + x.priceDeltaMinor, 0);
    return sum + (line.menuItem.priceMinor + modDelta) * line.quantity;
  }, 0);
  const cartTax = computeTaxMinor(cartSubtotal, snapshot.taxRateBps);
  const cartTotal = cartSubtotal + cartTax;

  function addDirectly(item: MenuItem) {
    if (item.modifierGroups.length > 0) {
      const defaults: Record<string, string> = {};
      for (const g of item.modifierGroups) {
        if (g.options[0]) defaults[g.id] = g.options[0].id;
      }
      setModDraft(defaults);
      setModNote('');
      setModifierItem(item);
      return;
    }
    pushCartLine(item, [], '');
  }

  function pushCartLine(
    item: MenuItem,
    selectedModifiers: CartLine['selectedModifiers'],
    specialInstructions: string,
  ) {
    const modKey = selectedModifiers.map((m) => `${m.groupId}:${m.optionId}`).sort().join('|');
    const key = `${item.id}::${modKey}::${specialInstructions.trim()}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { key, menuItem: item, quantity: 1, selectedModifiers, specialInstructions: specialInstructions.trim() }];
    });
    onNotify(`Added ${item.name}`, 'default');
  }

  function confirmModifierAdd() {
    if (!modifierItem) return;
    const selected: CartLine['selectedModifiers'] = [];
    for (const g of modifierItem.modifierGroups) {
      const chosenId = modDraft[g.id];
      const opt = g.options.find((o) => o.id === chosenId);
      if (opt) {
        selected.push({ groupId: g.id, optionId: opt.id, label: opt.label, priceDeltaMinor: opt.priceDeltaMinor });
      }
    }
    pushCartLine(modifierItem, selected, modNote);
    setModifierItem(null);
  }

  function updateQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    );
  }

  async function submitOrder() {
    if (!activeTable || cart.length === 0) return;
    setPlacing(true);
    try {
      const res = await api.placeOrder({
        type: 'DINE_IN',
        tableId: activeTable.id,
        sessionId: activeTable.currentSessionId,
        notes: orderNotes.trim() || null,
        items: cart.map((l) => ({
          menuItemId: l.menuItem.id,
          quantity: l.quantity,
          selectedModifiers: l.selectedModifiers.map((m) => ({
            groupId: m.groupId,
            optionId: m.optionId,
          })),
          specialInstructions: l.specialInstructions || null,
        })),
      });
      setCart([]);
      setOrderNotes('');
      onNotify(`Order ${res.order.orderNumber} sent to kitchen!`, 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Order failed', 'danger');
    } finally {
      setPlacing(false);
    }
  }

  async function openBill() {
    if (!activeTable?.currentSessionId) {
      onNotify('Place an order first to generate a table bill', 'default');
      return;
    }
    try {
      const res = await api.getSessionBill(activeTable.currentSessionId);
      setPendingUpiPayment(null);
      setTipMinor(0);
      setBillModal(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not fetch bill', 'danger');
    }
  }

  async function handlePay() {
    if (!billModal) return;
    try {
      const res = await api.payBill(billModal.bill.id, payProvider, tipMinor);
      if (res.bill.status === 'PAID') {
        setBillModal({ bill: res.bill, payments: [res.payment] });
        setPendingUpiPayment(null);
        onNotify(`Bill settled for Table ${activeTable?.code} — table queued for cleaning`, 'success');
        onRefresh();
      } else {
        setBillModal({ bill: res.bill, payments: [res.payment] });
        setPendingUpiPayment(res.payment);
        onNotify('UPI intent generated — confirm payment once scanned', 'default');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Payment error', 'danger');
    }
  }

  async function handleConfirmUpi() {
    if (!pendingUpiPayment) return;
    try {
      const res = await api.confirmPayment(pendingUpiPayment.id);
      setBillModal({ bill: res.bill, payments: [res.payment] });
      setPendingUpiPayment(null);
      onNotify('Payment confirmed! Thank you for dining with us.', 'success');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Confirmation failed', 'danger');
    }
  }

  return (
    <div>
      <SurfaceHeader
        eyebrow="Guest Self-Service"
        title={activeTable ? `Table ${activeTable.code} — Digital Menu` : 'Digital Menu'}
        subtitle="Scan, customize, send straight to kitchen stations, track live status, and settle your bill without waiting."
        actions={
          <>
            <div className="row" style={{ background: 'var(--bg-elevated)', padding: '5px 10px', borderRadius: 10, border: '1px solid var(--border)' }}>
              <QrCode size={16} color="var(--accent)" />
              <label htmlFor="guest-table-select" className="muted" style={{ fontSize: '0.8rem' }}>
                Table:
              </label>
              <select
                id="guest-table-select"
                className="select"
                style={{ width: 'auto', border: 0, padding: '4px 6px', fontWeight: 600 }}
                value={activeTable?.id ?? ''}
                onChange={(e) => onSelectTableId(e.target.value)}
              >
                {snapshot.tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} ({t.capacity}-seat • {t.state.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            </div>
            <Button id="open-bill-btn" variant="secondary" onClick={openBill}>
              <Receipt size={16} />
              View Bill &amp; Pay
            </Button>
          </>
        }
      />

      <div className="guest-layout">
        <div className="stack-md">
          {/* Search + Dietary Filters */}
          <Card>
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div className="row" style={{ flex: '1 1 240px', position: 'relative' }}>
                <Search size={16} color="var(--ink-soft)" style={{ position: 'absolute', left: 12 }} />
                <input
                  id="menu-search-input"
                  className="input"
                  style={{ paddingLeft: 36 }}
                  placeholder="Search dishes, ingredients..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="row-wrap">
                {DIET_FILTERS.map((df) => (
                  <button
                    key={df.id}
                    type="button"
                    className={`chip ${dietFilter === df.id ? 'is-active' : ''}`}
                    onClick={() => setDietFilter(df.id)}
                  >
                    {df.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="category-pills" style={{ marginTop: 12 }}>
              <button
                type="button"
                className={`chip ${categoryId === 'ALL' ? 'is-active' : ''}`}
                onClick={() => setCategoryId('ALL')}
              >
                All Categories
              </button>
              {snapshot.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`chip ${categoryId === cat.id ? 'is-active' : ''}`}
                  onClick={() => setCategoryId(cat.id)}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </Card>

          {/* Menu Cards */}
          {filteredItems.length === 0 ? (
            <Card>
              <EmptyState title="No matching dishes" description="Try clearing the search or dietary filter." />
            </Card>
          ) : (
            <div className="menu-grid">
              {filteredItems.map((item) => {
                const isVeg = item.dietaryTags.includes('VEG') || item.dietaryTags.includes('VEGAN');
                return (
                  <Card
                    key={item.id}
                    padded={false}
                    className={`menu-card ${item.isAvailable ? '' : 'is-unavailable'}`}
                  >
                    <div>
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <span className={`diet-dot ${isVeg ? 'diet-dot--veg' : 'diet-dot--nonveg'}`} />
                          <span className="mono muted" style={{ fontSize: '0.7rem' }}>
                            {item.station} • {item.prepTimeMin}m
                          </span>
                        </div>
                        {!item.isAvailable ? <StatusBadge label="Sold Out" tone="danger" /> : null}
                      </div>
                      <h3 className="menu-card__title">{item.name}</h3>
                      <p className="menu-card__desc">{item.description}</p>
                    </div>
                    <div className="row-between">
                      <div>
                        <span className="menu-card__price">{formatMoney(item.priceMinor, snapshot.currency)}</span>
                        {item.modifierGroups.length > 0 ? (
                          <div className="muted" style={{ fontSize: '0.7rem' }}>Customizable</div>
                        ) : null}
                      </div>
                      <Button
                        id={`add-item-${item.id}`}
                        size="sm"
                        variant={item.isAvailable ? 'primary' : 'secondary'}
                        disabled={!item.isAvailable}
                        onClick={() => addDirectly(item)}
                      >
                        <Plus size={14} />
                        Add
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Live Order Tracker for this table */}
          {tableOrders.length > 0 ? (
            <Card>
              <div className="row-between" style={{ marginBottom: 12 }}>
                <h3 style={{ fontSize: '1.05rem' }}>Live Orders — Table {activeTable?.code}</h3>
                <StatusBadge label={`${tableOrders.length} active`} tone="info" />
              </div>
              <div className="stack-sm">
                {tableOrders.map((ord) => (
                  <div
                    key={ord.id}
                    style={{
                      padding: 12,
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="row-between">
                      <div className="row">
                        <span className="mono" style={{ fontWeight: 700 }}>{ord.orderNumber}</span>
                        <span className="muted" style={{ fontSize: '0.82rem' }}>
                          {ord.items.map((i) => `${i.quantity}× ${i.nameSnapshot}`).join(', ')}
                        </span>
                      </div>
                      <StatusBadge
                        label={ord.status}
                        tone={
                          ord.status === 'READY' || ord.status === 'SERVED'
                            ? 'success'
                            : ord.status === 'PREPARING'
                              ? 'warning'
                              : 'info'
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>

        {/* Sticky Right Rail: Cart + Raise Request */}
        <aside className="sticky-rail">
          <Card>
            <div className="row-between" style={{ marginBottom: 8 }}>
              <div className="row">
                <ShoppingBag size={18} color="var(--accent)" />
                <h3 style={{ fontSize: '1rem' }}>Your Order</h3>
              </div>
              <span className="mono muted" style={{ fontSize: '0.8rem' }}>
                {cart.reduce((s, l) => s + l.quantity, 0)} items
              </span>
            </div>

            {cart.length === 0 ? (
              <p className="muted" style={{ fontSize: '0.86rem', margin: '10px 0 0' }}>
                Tap <strong>Add</strong> on any dish to build your order and send it straight to the kitchen.
              </p>
            ) : (
              <>
                <div>
                  {cart.map((line) => {
                    const modDelta = line.selectedModifiers.reduce((m, x) => m + x.priceDeltaMinor, 0);
                    return (
                      <div key={line.key} className="cart-item">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{line.menuItem.name}</div>
                          {line.selectedModifiers.length > 0 ? (
                            <div className="muted" style={{ fontSize: '0.75rem' }}>
                              {line.selectedModifiers.map((m) => m.label).join(', ')}
                            </div>
                          ) : null}
                          <div className="mono muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                            {formatMoney((line.menuItem.priceMinor + modDelta) * line.quantity, snapshot.currency)}
                          </div>
                        </div>
                        <div className="qty-control">
                          <button type="button" onClick={() => updateQty(line.key, -1)}>−</button>
                          <span>{line.quantity}</span>
                          <button type="button" onClick={() => updateQty(line.key, 1)}>+</button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <input
                  className="input"
                  style={{ marginTop: 12 }}
                  placeholder="Kitchen note (e.g., serve together)"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                />

                <div className="stack-sm" style={{ marginTop: 14, fontSize: '0.88rem' }}>
                  <div className="row-between muted">
                    <span>Subtotal</span>
                    <span className="mono">{formatMoney(cartSubtotal, snapshot.currency)}</span>
                  </div>
                  <div className="row-between muted">
                    <span>GST ({(snapshot.taxRateBps / 100).toFixed(0)}%)</span>
                    <span className="mono">{formatMoney(cartTax, snapshot.currency)}</span>
                  </div>
                  <div className="row-between" style={{ fontWeight: 700, fontSize: '1rem' }}>
                    <span>Total</span>
                    <span className="mono">{formatMoney(cartTotal, snapshot.currency)}</span>
                  </div>
                </div>

                <Button
                  id="submit-order-btn"
                  fullWidth
                  size="lg"
                  style={{ marginTop: 14 }}
                  disabled={placing}
                  onClick={submitOrder}
                >
                  <Sparkles size={16} />
                  {placing ? 'Sending to Kitchen...' : `Send Order • ${formatMoney(cartTotal, snapshot.currency)}`}
                </Button>
              </>
            )}
          </Card>

          {activeTable ? (
            <RaiseRequestPanel
              tableId={activeTable.id}
              tableCode={activeTable.code}
              activeRequests={tableRequests}
              onNotify={onNotify}
              onRefresh={onRefresh}
            />
          ) : null}
        </aside>
      </div>

      {/* Modifier Modal */}
      {modifierItem ? (
        <div className="modal-backdrop" onClick={() => setModifierItem(null)}>
          <div className="modal-card stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h3>{modifierItem.name}</h3>
              <span className="mono">{formatMoney(modifierItem.priceMinor, snapshot.currency)}</span>
            </div>
            {modifierItem.modifierGroups.map((group) => (
              <div key={group.id} className="stack-sm">
                <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{group.name}</div>
                <div className="row-wrap">
                  {group.options.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`chip ${modDraft[group.id] === opt.id ? 'is-active' : ''}`}
                      onClick={() => setModDraft((prev) => ({ ...prev, [group.id]: opt.id }))}
                    >
                      {opt.label}
                      {opt.priceDeltaMinor > 0
                        ? ` (+${formatMoney(opt.priceDeltaMinor, snapshot.currency)})`
                        : ''}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="field">
              <label htmlFor="mod-special">Special instructions</label>
              <input
                id="mod-special"
                className="input"
                placeholder="No onion, extra crisp..."
                value={modNote}
                onChange={(e) => setModNote(e.target.value)}
              />
            </div>
            <div className="row-between">
              <Button variant="ghost" onClick={() => setModifierItem(null)}>Cancel</Button>
              <Button onClick={confirmModifierAdd}>Add to Order</Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Bill & Checkout Modal */}
      {billModal ? (
        <div className="modal-backdrop" onClick={() => setBillModal(null)}>
          <div className="modal-card stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <div>
                <div className="rms-eyebrow">Table {billModal.bill.tableCode} Folio</div>
                <h3>Your Bill</h3>
              </div>
              <StatusBadge
                label={billModal.bill.status}
                tone={billModal.bill.status === 'PAID' ? 'success' : 'warning'}
              />
            </div>

            <div className="stack-sm" style={{ maxHeight: 190, overflowY: 'auto' }}>
              {billModal.bill.lineItems.map((li, idx) => (
                <div key={`${li.orderId}-${idx}`} className="row-between" style={{ fontSize: '0.88rem' }}>
                  <span>
                    {li.quantity}× {li.itemName} <span className="mono muted">{li.orderNumber}</span>
                  </span>
                  <span className="mono">{formatMoney(li.lineTotalMinor, snapshot.currency)}</span>
                </div>
              ))}
            </div>

            <hr className="divider" />
            <div className="stack-sm" style={{ fontSize: '0.9rem' }}>
              <div className="row-between muted">
                <span>Subtotal</span>
                <span className="mono">{formatMoney(billModal.bill.subtotalMinor, snapshot.currency)}</span>
              </div>
              <div className="row-between muted">
                <span>GST ({(snapshot.taxRateBps / 100).toFixed(0)}%)</span>
                <span className="mono">{formatMoney(billModal.bill.taxMinor, snapshot.currency)}</span>
              </div>
              {billModal.bill.status !== 'PAID' ? (
                <div className="row-between">
                  <span className="muted">Tip (optional)</span>
                  <div className="row" style={{ gap: 6 }}>
                    {[0, 5000, 10000].map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`chip ${tipMinor === t ? 'is-active' : ''}`}
                        onClick={() => setTipMinor(t)}
                      >
                        {t === 0 ? 'No tip' : formatMoney(t, snapshot.currency)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="row-between" style={{ fontSize: '1.1rem', fontWeight: 700 }}>
                <span>Total Due</span>
                <span className="mono">
                  {formatMoney(
                    billModal.bill.status === 'PAID'
                      ? billModal.bill.totalMinor
                      : billModal.bill.subtotalMinor + billModal.bill.taxMinor + tipMinor,
                    snapshot.currency,
                  )}
                </span>
              </div>
            </div>

            {billModal.bill.status === 'PAID' ? (
              <div className="upi-qr-box" style={{ background: 'var(--success-soft)', borderColor: 'var(--success)' }}>
                <CheckCircle2 size={28} color="var(--success)" />
                <strong>Payment Complete</strong>
                <span className="muted" style={{ fontSize: '0.84rem' }}>
                  Table {billModal.bill.tableCode} has been flagged for automatic turnover &amp; cleaning.
                </span>
                <Button variant="success" onClick={() => setBillModal(null)}>Done</Button>
              </div>
            ) : pendingUpiPayment ? (
              <div className="upi-qr-box">
                <QrCode size={68} color="var(--ink)" />
                <div className="mono" style={{ fontSize: '0.72rem', wordBreak: 'break-all' }}>
                  {pendingUpiPayment.upiIntentUrl}
                </div>
                <Button variant="success" fullWidth onClick={handleConfirmUpi}>
                  Simulate UPI Payment Confirmed
                </Button>
              </div>
            ) : (
              <div className="stack-sm">
                <div className="row-wrap">
                  {(['UPI_QR', 'MOCK', 'CASH'] as PaymentProvider[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`chip ${payProvider === p ? 'is-active' : ''}`}
                      onClick={() => setPayProvider(p)}
                    >
                      {p === 'UPI_QR' ? 'UPI QR' : p === 'MOCK' ? 'Instant Card (Demo)' : 'Cash'}
                    </button>
                  ))}
                </div>
                <Button id="pay-bill-btn" fullWidth size="lg" onClick={handlePay}>
                  {payProvider === 'UPI_QR' ? 'Generate UPI QR' : 'Pay & Close Table'}
                </Button>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
