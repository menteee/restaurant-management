/* Rasoi Flow — Guest Self-Service Interface Controller */
(function () {
  'use strict';
  var RF = window.RF;
  var esc = RF.esc;
  var money = RF.money;

  var BELL_OPTIONS = [
    { type: 'WATER', label: 'Refill Water', icon: 'droplet', priority: 'NORMAL' },
    { type: 'CUTLERY', label: 'Extra Cutlery', icon: 'utensils', priority: 'NORMAL' },
    { type: 'NAPKINS', label: 'Napkins & Tissue', icon: 'napkin', priority: 'LOW' },
    { type: 'CLEAN_TABLE', label: 'Clear & Wipe Table', icon: 'sparkles', priority: 'NORMAL' },
    { type: 'BILL', label: 'Request Bill', icon: 'receipt', priority: 'HIGH' },
    { type: 'STAFF_ASSIST', label: 'Call Team Member', icon: 'bell', priority: 'HIGH' },
    { type: 'ALLERGY_HELP', label: 'Allergy Alert', icon: 'alert', priority: 'URGENT' },
  ];

  var state = {
    tab: 'menu',
    mode: 'DINE_IN', // DINE_IN | TAKEAWAY
    tables: [],
    zones: [],
    activeTable: null,
    sessionId: null,
    guestName: localStorage.getItem('rf_guest_name') || '',
    categories: [],
    items: [],
    currency: 'INR',
    taxRateBps: 500,
    serviceChargeBps: 0,
    serviceOpen: true,
    takeawayEnabled: true,
    search: '',
    diet: 'ALL',
    category: 'ALL',
    cart: [],
    orders: [],
    lookedUpOrders: [],
    requests: [],
    billData: null,
    tipPct: 0,
    splitCount: 1,
    payMethod: 'UPI_QR',
    stars: { rating: 5, foodRating: 5, serviceRating: 5 },
    placingOrder: false,
    ws: null,
  };

  function announce(text) {
    var el = document.getElementById('guest-sr-status');
    if (el) el.textContent = text;
  }

  function cartStorageKey() {
    return 'rf_cart_' + (state.mode === 'TAKEAWAY' ? 'takeaway' : (state.activeTable ? state.activeTable.id : 'none'));
  }

  function loadCart() {
    try {
      var raw = localStorage.getItem(cartStorageKey());
      state.cart = raw ? JSON.parse(raw) : [];
    } catch (e) {
      state.cart = [];
    }
    updateCartBar();
  }

  function saveCart() {
    try { localStorage.setItem(cartStorageKey(), JSON.stringify(state.cart)); } catch (e) {}
    updateCartBar();
  }

  function cartTotals() {
    var count = 0;
    var sub = 0;
    state.cart.forEach(function (c) {
      count += c.quantity;
      sub += c.unitPriceMinor * c.quantity;
    });
    var tax = Math.round((sub * state.taxRateBps) / 10000);
    return { count: count, sub: sub, tax: tax, total: sub + tax };
  }

  function updateCartBar() {
    var t = cartTotals();
    var bar = document.getElementById('floating-cart');
    if (t.count > 0 && state.tab === 'menu') {
      bar.classList.remove('hidden');
      document.getElementById('cart-count-pill').textContent = t.count + (t.count === 1 ? ' item' : ' items');
      document.getElementById('cart-total-pill').textContent = money(t.total, state.currency);
    } else {
      bar.classList.add('hidden');
    }
  }

  function switchTab(tab) {
    state.tab = tab;
    ['menu', 'orders', 'help', 'bill'].forEach(function (id) {
      var btn = document.getElementById('tab-' + id);
      var panel = document.getElementById('panel-' + id);
      var active = id === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      panel.classList.toggle('hidden', !active);
    });
    updateCartBar();
    if (tab === 'orders') loadOrders();
    if (tab === 'help') loadRequests();
    if (tab === 'bill') loadBill();
  }

  async function initData() {
    var params = new URLSearchParams(location.search);
    var qrTableCode = params.get('table');
    var qrToken = params.get('qr');
    var tableIdParam = params.get('table_id');
    var modeParam = params.get('mode');

    var results = await Promise.all([
      RF.api('/v1/menu'),
      RF.api('/v1/tables'),
    ]);

    var menu = results[0];
    state.categories = menu.categories || [];
    state.items = menu.items || [];
    state.currency = menu.currency || 'INR';
    state.taxRateBps = menu.taxRateBps || 500;
    state.serviceChargeBps = menu.serviceChargeBps || 0;
    state.serviceOpen = menu.serviceOpen !== false;
    state.takeawayEnabled = menu.takeawayEnabled !== false;

    var tblRes = results[1];
    state.tables = tblRes.tables || [];
    state.zones = tblRes.zones || [];
    if (tblRes.branch) {
      document.getElementById('branch-title').textContent = tblRes.branch.name;
      if (tblRes.branch.settings && tblRes.branch.settings.tagline) {
        document.getElementById('branch-tagline').textContent = tblRes.branch.settings.tagline;
      }
    }

    document.getElementById('service-closed-banner').classList.toggle('hidden', state.serviceOpen);
    document.getElementById('mode-takeaway').classList.toggle('hidden', !state.takeawayEnabled);

    if (modeParam && modeParam.toLowerCase() === 'takeaway' && state.takeawayEnabled) {
      state.mode = 'TAKEAWAY';
    } else if (qrToken) {
      try {
        var ex = await RF.api('/v1/tables/sessions/qr', {
          method: 'POST',
          body: { qrToken: qrToken, tableCode: qrTableCode || undefined },
        });
        window.__rfAuthToken = ex.token;
        state.activeTable = ex.table;
        state.sessionId = ex.session.id;
        localStorage.setItem('rf_last_table_id', ex.table.id);
        RF.toast('Checked in to Table ' + ex.table.code, 'ok');
      } catch (e) {
        RF.toast(e.message, 'err');
      }
    } else if (tableIdParam) {
      state.activeTable = state.tables.find(function (t) { return t.id === tableIdParam; }) || null;
    } else if (qrTableCode) {
      state.activeTable = state.tables.find(function (t) { return t.code.toUpperCase() === qrTableCode.toUpperCase(); }) || null;
    }

    if (!state.activeTable && state.mode === 'DINE_IN') {
      var savedId = localStorage.getItem('rf_last_table_id');
      state.activeTable = state.tables.find(function (t) { return t.id === savedId; })
        || state.tables.find(function (t) { return t.state === 'OCCUPIED'; })
        || state.tables[0]
        || null;
    }
    if (state.activeTable && !state.sessionId) {
      state.sessionId = state.activeTable.currentSessionId || null;
    }

    var nameInput = document.getElementById('takeaway-guest-name');
    nameInput.value = state.guestName;

    updateTableHeader();
    loadCart();
    renderCatPills();
    renderMenu();
    renderBellGrid();
    renderStarPickers();
    await Promise.all([loadOrders(), loadRequests(), loadBill()]);
    connectRealtime();
  }

  function updateTableHeader() {
    var pill = document.getElementById('table-pill-label');
    var ey = document.getElementById('welcome-eyebrow');
    var hd = document.getElementById('welcome-heading');
    var sub = document.getElementById('welcome-sub');
    var nameBar = document.getElementById('takeaway-name-bar');
    document.getElementById('mode-dinein').classList.toggle('active', state.mode === 'DINE_IN');
    document.getElementById('mode-takeaway').classList.toggle('active', state.mode === 'TAKEAWAY');
    nameBar.classList.toggle('hidden', state.mode !== 'TAKEAWAY');

    if (state.mode === 'TAKEAWAY') {
      pill.textContent = 'Takeaway';
      ey.textContent = 'Takeaway Pickup';
      hd.textContent = 'Skip the line — order ahead';
      sub.textContent = 'We will prepare your order fresh and show its live pickup status under Orders.';
    } else if (state.activeTable) {
      pill.textContent = 'Table ' + state.activeTable.code;
      ey.textContent = 'Dine-In • Table ' + state.activeTable.code + ' (' + state.activeTable.capacity + ' seats)';
      hd.textContent = 'Table ' + state.activeTable.code + ' Digital Menu';
      sub.textContent = 'Orders fire directly to kitchen stations. Track progress, call our team, or pay by UPI anytime.';
    } else {
      pill.textContent = 'Select Table';
      ey.textContent = 'Welcome';
      hd.textContent = 'Order directly to the kitchen';
    }
  }

  function openTablePicker() {
    var wrap = document.createElement('div');
    wrap.className = 'stack';

    var modeRow = document.createElement('div');
    modeRow.className = 'row';
    modeRow.innerHTML =
      '<button type="button" class="btn ' + (state.mode === 'DINE_IN' ? '' : 'btn-secondary') + ' btn-sm" id="tp-dine">Dine-In Table</button>' +
      (state.takeawayEnabled ? '<button type="button" class="btn ' + (state.mode === 'TAKEAWAY' ? '' : 'btn-secondary') + ' btn-sm" id="tp-take">Takeaway Pickup</button>' : '');
    wrap.appendChild(modeRow);

    var grid = document.createElement('div');
    grid.className = 'floor-grid';
    state.tables.forEach(function (t) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tbl-card st-' + t.state;
      var selected = state.mode === 'DINE_IN' && state.activeTable && state.activeTable.id === t.id;
      if (selected) btn.style.borderColor = 'var(--accent)';
      btn.disabled = t.state === 'OUT_OF_SERVICE';
      btn.innerHTML =
        '<div class="row-between"><strong class="mono" style="font-size:1.1rem;">' + esc(t.code) + '</strong>' + (selected ? '<span class="badge badge-accent">Current</span>' : RF.tableStateBadge(t.state)) + '</div>' +
        '<div class="xs muted">' + t.capacity + ' seats</div>';
      btn.onclick = function () {
        state.mode = 'DINE_IN';
        state.activeTable = t;
        state.sessionId = t.currentSessionId || null;
        localStorage.setItem('rf_last_table_id', t.id);
        updateTableHeader();
        loadCart();
        loadOrders();
        loadRequests();
        loadBill();
        if (state.ws) state.ws.subscribe(['table:' + t.id]);
        RF.closeModal();
        RF.toast('Switched to Table ' + t.code, 'ok');
      };
      grid.appendChild(btn);
    });
    wrap.appendChild(grid);

    RF.openModal({ title: 'Choose Table or Takeaway', body: wrap, size: 'lg' });
    document.getElementById('tp-dine').onclick = function () {
      state.mode = 'DINE_IN';
      updateTableHeader();
    };
    var tpTake = document.getElementById('tp-take');
    if (tpTake) {
      tpTake.onclick = function () {
        state.mode = 'TAKEAWAY';
        updateTableHeader();
        loadCart();
        RF.closeModal();
        RF.toast('Takeaway mode selected', 'ok');
      };
    }
  }

  function renderCatPills() {
    var el = document.getElementById('cat-pills');
    var html = '<button type="button" class="chip chip-accent ' + (state.category === 'ALL' ? 'active' : '') + '" data-cat="ALL">All Dishes (' + state.items.length + ')</button>';
    state.categories.forEach(function (c) {
      var count = state.items.filter(function (i) { return i.categoryId === c.id; }).length;
      if (!count) return;
      html += '<button type="button" class="chip chip-accent ' + (state.category === c.id ? 'active' : '') + '" data-cat="' + esc(c.id) + '">' + esc(c.name) + ' (' + count + ')</button>';
    });
    el.innerHTML = html;
    el.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        state.category = b.dataset.cat;
        renderCatPills();
        renderMenu();
      };
    });
  }

  function filteredItems() {
    var q = state.search.trim().toLowerCase();
    return state.items.filter(function (item) {
      if (state.category !== 'ALL' && item.categoryId !== state.category) return false;
      if (state.diet !== 'ALL') {
        var tags = item.dietaryTags || [];
        if (state.diet === 'VEG' && !RF.isVeg(tags)) return false;
        if (state.diet !== 'VEG' && tags.indexOf(state.diet) < 0) return false;
      }
      if (q) {
        var hay = (item.name + ' ' + item.description + ' ' + (item.dietaryTags || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function cartQtyForItem(itemId) {
    return state.cart
      .filter(function (c) { return c.menuItemId === itemId; })
      .reduce(function (acc, c) { return acc + c.quantity; }, 0);
  }

  function addDirectToCart(item) {
    if (!item.isAvailable) return;
    if (item.modifierGroups && item.modifierGroups.length > 0) {
      openCustomizeModal(item);
      return;
    }
    var existing = state.cart.find(function (c) {
      return c.menuItemId === item.id && (!c.selectedModifiers || c.selectedModifiers.length === 0) && !c.specialInstructions;
    });
    var currentQty = cartQtyForItem(item.id);
    if (item.stockCount !== null && item.stockCount !== undefined && currentQty + 1 > item.stockCount) {
      RF.toast('Only ' + item.stockCount + ' left of ' + item.name, 'warn');
      return;
    }
    if (existing) {
      existing.quantity += 1;
    } else {
      state.cart.push({
        key: RF.idemKey('c'),
        menuItemId: item.id,
        name: item.name,
        unitPriceMinor: item.priceMinor,
        quantity: 1,
        selectedModifiers: [],
        specialInstructions: '',
      });
    }
    saveCart();
    renderMenu();
    announce('Added ' + item.name + ' to cart.');
    RF.toast('Added ' + item.name, 'ok');
  }

  function decrementItem(itemId) {
    for (var i = state.cart.length - 1; i >= 0; i--) {
      if (state.cart[i].menuItemId === itemId) {
        state.cart[i].quantity -= 1;
        if (state.cart[i].quantity <= 0) state.cart.splice(i, 1);
        break;
      }
    }
    saveCart();
    renderMenu();
  }

  function openCustomizeModal(item) {
    var selected = {};
    (item.modifierGroups || []).forEach(function (g) {
      if (g.options && g.options[0]) {
        selected[g.id] = g.options[0];
      }
    });

    var body = document.createElement('div');
    body.className = 'stack';
    body.innerHTML =
      '<div class="row" style="gap:8px;">' + RF.dietMark(item.dietaryTags) + '<strong>' + esc(item.name) + '</strong><span class="mono muted">' + money(item.priceMinor, state.currency) + '</span></div>' +
      '<p class="small muted">' + esc(item.description) + '</p>';

    (item.modifierGroups || []).forEach(function (g) {
      var fs = document.createElement('fieldset');
      fs.style.cssText = 'border:1px solid var(--border);border-radius:10px;padding:12px;margin:0;';
      var lg = document.createElement('legend');
      lg.className = 'small bold';
      lg.style.padding = '0 6px';
      lg.textContent = g.name + (g.required ? ' (Required)' : ' (Optional)');
      fs.appendChild(lg);
      var optsDiv = document.createElement('div');
      optsDiv.className = 'stack-xs';
      (g.options || []).forEach(function (opt, idx) {
        var lbl = document.createElement('label');
        lbl.className = 'row-between';
        lbl.style.cssText = 'cursor:pointer;padding:6px 4px;border-radius:6px;';
        lbl.innerHTML =
          '<span class="row"><input type="radio" name="mod_' + esc(g.id) + '" value="' + esc(opt.id) + '" ' + (idx === 0 ? 'checked' : '') + ' style="width:18px;height:18px;accent-color:var(--accent);" /><span>' + esc(opt.label) + '</span></span>' +
          '<span class="mono small muted">' + (opt.priceDeltaMinor > 0 ? '+' + money(opt.priceDeltaMinor, state.currency) : 'Included') + '</span>';
        lbl.querySelector('input').onchange = function () {
          selected[g.id] = opt;
          updateBtn();
        };
        optsDiv.appendChild(lbl);
      });
      fs.appendChild(optsDiv);
      body.appendChild(fs);
    });

    var noteWrap = document.createElement('div');
    noteWrap.className = 'field';
    noteWrap.innerHTML =
      '<label class="field-label" for="cust-item-note">Special Instructions (optional)</label>' +
      '<input id="cust-item-note" class="input" maxlength="200" placeholder="e.g., less oil, extra crispy, no peanuts" />';
    body.appendChild(noteWrap);

    var qty = 1;
    var foot = document.createElement('div');
    foot.className = 'row-between';
    foot.style.width = '100%';
    foot.innerHTML =
      '<div class="qty-pill">' +
        '<button type="button" id="cm-minus" aria-label="Decrease quantity">−</button>' +
        '<span id="cm-qty">1</span>' +
        '<button type="button" id="cm-plus" aria-label="Increase quantity">+</button>' +
      '</div>' +
      '<button type="button" class="btn" id="cm-add">Add to Cart</button>';

    function unitPrice() {
      var delta = 0;
      Object.keys(selected).forEach(function (k) { delta += Number(selected[k].priceDeltaMinor || 0); });
      return item.priceMinor + delta;
    }

    function updateBtn() {
      document.getElementById('cm-qty').textContent = String(qty);
      document.getElementById('cm-add').textContent = 'Add ' + qty + ' • ' + money(unitPrice() * qty, state.currency);
    }

    RF.openModal({ title: 'Customize Dish', body: body, footer: foot });
    updateBtn();
    document.getElementById('cm-minus').onclick = function () { if (qty > 1) { qty -= 1; updateBtn(); } };
    document.getElementById('cm-plus').onclick = function () {
      if (item.stockCount !== null && item.stockCount !== undefined && cartQtyForItem(item.id) + qty + 1 > item.stockCount) {
        RF.toast('Only ' + item.stockCount + ' left in stock', 'warn');
        return;
      }
      if (qty < 15) { qty += 1; updateBtn(); }
    };
    document.getElementById('cm-add').onclick = function () {
      var mods = Object.keys(selected).map(function (gid) {
        var g = (item.modifierGroups || []).find(function (mg) { return mg.id === gid; });
        var o = selected[gid];
        return { groupId: gid, groupName: g ? g.name : '', optionId: o.id, label: o.label, priceDeltaMinor: o.priceDeltaMinor || 0 };
      });
      var note = (document.getElementById('cust-item-note').value || '').trim();
      state.cart.push({
        key: RF.idemKey('c'),
        menuItemId: item.id,
        name: item.name,
        unitPriceMinor: unitPrice(),
        quantity: qty,
        selectedModifiers: mods,
        specialInstructions: note,
      });
      saveCart();
      renderMenu();
      RF.closeModal();
      announce('Added ' + qty + ' ' + item.name + ' to cart.');
      RF.toast('Added ' + qty + '× ' + item.name, 'ok');
    };
  }

  function renderMenu() {
    var grid = document.getElementById('menu-grid');
    var list = filteredItems();
    if (!list.length) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;"><strong>No matching dishes found</strong><p class="small">Try clearing your search or dietary filters.</p></div>';
      return;
    }
    var html = list.map(function (item) {
      var qty = cartQtyForItem(item.id);
      var soldOut = !item.isAvailable;
      var lowStock = item.isAvailable && item.stockCount !== null && item.stockCount !== undefined && item.stockCount <= 6;
      var tags = (item.dietaryTags || []).filter(function (t) { return t !== 'VEG'; }).map(function (t) {
        var cls = t === 'SPICY' ? 'badge-danger' : t === 'VEGAN' ? 'badge-success' : t === 'CONTAINS_NUTS' ? 'badge-warning' : '';
        return '<span class="badge ' + cls + '">' + esc(RF.tagLabel(t)) + '</span>';
      }).join('');
      var action = '';
      if (soldOut) {
        action = '<span class="badge badge-danger">Sold Out</span>';
      } else if (qty > 0 && !(item.modifierGroups && item.modifierGroups.length)) {
        action = '<div class="qty-pill" role="group" aria-label="Quantity for ' + esc(item.name) + '">' +
          '<button type="button" data-dec="' + esc(item.id) + '" aria-label="Remove one ' + esc(item.name) + '">−</button>' +
          '<span>' + qty + '</span>' +
          '<button type="button" data-inc="' + esc(item.id) + '" aria-label="Add one more ' + esc(item.name) + '">+</button>' +
          '</div>';
      } else {
        var label = qty > 0 ? ('Add + (' + qty + ' in cart)') : ((item.modifierGroups && item.modifierGroups.length) ? 'Customize +' : 'Add +');
        action = '<button type="button" class="btn btn-sm" data-inc="' + esc(item.id) + '" aria-label="' + esc(label + ' ' + item.name) + '">' + esc(label) + '</button>';
      }
      return '<article class="menu-card ' + (soldOut ? 'sold-out' : '') + '">' +
        '<div class="row-between">' +
          '<div class="row" style="gap:6px;">' + RF.dietMark(item.dietaryTags) + '<span class="mono xs muted">' + esc(item.prepTimeMin) + ' min</span>' + (lowStock ? '<span class="badge badge-warning">Only ' + item.stockCount + ' left</span>' : '') + '</div>' +
          tags +
        '</div>' +
        '<div class="stack-xs grow">' +
          '<h3 style="font-size:1.02rem;">' + esc(item.name) + '</h3>' +
          '<p class="muted small">' + esc(item.description) + '</p>' +
        '</div>' +
        '<div class="row-between" style="padding-top:4px;border-top:1px solid var(--border);">' +
          '<strong class="mono tabular" style="font-size:1.02rem;">' + money(item.priceMinor, state.currency) + '</strong>' +
          action +
        '</div>' +
      '</article>';
    }).join('');
    grid.innerHTML = html;

    grid.querySelectorAll('[data-inc]').forEach(function (btn) {
      btn.onclick = function () {
        var item = state.items.find(function (i) { return i.id === btn.dataset.inc; });
        if (item) addDirectToCart(item);
      };
    });
    grid.querySelectorAll('[data-dec]').forEach(function (btn) {
      btn.onclick = function () { decrementItem(btn.dataset.dec); };
    });
  }

  function openCartModal() {
    var totals = cartTotals();
    var body = document.createElement('div');
    body.className = 'stack';

    if (!state.cart.length) {
      body.innerHTML = '<div class="empty-state">Your cart is empty.</div>';
      RF.openModal({ title: 'Your Cart', body: body });
      return;
    }

    var modeTxt = state.mode === 'TAKEAWAY' ? ('Takeaway' + (state.guestName ? ' • ' + state.guestName : '')) : (state.activeTable ? ('Table ' + state.activeTable.code) : 'No table selected');
    body.innerHTML = '<div class="callout-banner"><span class="small bold">Ordering for: ' + esc(modeTxt) + '</span><button type="button" class="btn btn-ghost btn-xs" id="cart-switch-tbl">Change</button></div>';

    var list = document.createElement('div');
    list.className = 'stack-sm';
    state.cart.forEach(function (c, idx) {
      var modTxt = (c.selectedModifiers || []).map(function (m) { return m.label; }).join(', ');
      var row = document.createElement('div');
      row.className = 'row-between';
      row.style.cssText = 'padding-bottom:10px;border-bottom:1px solid var(--border);align-items:flex-start;';
      row.innerHTML =
        '<div class="grow stack-xs">' +
          '<strong class="small">' + esc(c.name) + '</strong>' +
          (modTxt ? '<span class="xs muted">' + esc(modTxt) + '</span>' : '') +
          (c.specialInstructions ? '<span class="xs text-accent">Note: ' + esc(c.specialInstructions) + '</span>' : '') +
          '<span class="mono xs muted">' + money(c.unitPriceMinor, state.currency) + ' each</span>' +
        '</div>' +
        '<div class="row" style="gap:10px;">' +
          '<div class="qty-pill">' +
            '<button type="button" data-ci-dec="' + idx + '" aria-label="Decrease ' + esc(c.name) + '">−</button>' +
            '<span>' + c.quantity + '</span>' +
            '<button type="button" data-ci-inc="' + idx + '" aria-label="Increase ' + esc(c.name) + '">+</button>' +
          '</div>' +
          '<strong class="mono small tabular" style="min-width:58px;text-align:right;">' + money(c.unitPriceMinor * c.quantity, state.currency) + '</strong>' +
        '</div>';
      list.appendChild(row);
    });
    body.appendChild(list);

    var noteWrap = document.createElement('div');
    noteWrap.className = 'field';
    noteWrap.innerHTML =
      '<label class="field-label" for="cart-order-note">Kitchen Note (optional)</label>' +
      '<input id="cart-order-note" class="input" maxlength="250" placeholder="e.g., bring starters together, birthday note" />';
    body.appendChild(noteWrap);

    var sum = document.createElement('div');
    sum.className = 'card card-soft card-tight stack-xs small';
    sum.innerHTML =
      '<div class="row-between"><span class="muted">Subtotal</span><span class="mono tabular">' + money(totals.sub, state.currency) + '</span></div>' +
      '<div class="row-between"><span class="muted">GST (' + (state.taxRateBps / 100) + '%)</span><span class="mono tabular">' + money(totals.tax, state.currency) + '</span></div>' +
      '<div class="row-between" style="font-size:1rem;font-weight:700;padding-top:4px;border-top:1px solid var(--border);"><span>Estimated Total</span><span class="mono tabular">' + money(totals.total, state.currency) + '</span></div>';
    body.appendChild(sum);

    var foot = document.createElement('div');
    foot.className = 'row-between';
    foot.style.width = '100%';
    foot.innerHTML =
      '<button type="button" class="btn btn-danger btn-sm" id="cart-clear">Clear</button>' +
      '<button type="button" class="btn btn-lg" id="cart-place" ' + (!state.serviceOpen ? 'disabled' : '') + '>Place Order • ' + money(totals.total, state.currency) + '</button>';

    RF.openModal({ title: 'Review Your Order', body: body, footer: foot });
    document.getElementById('cart-switch-tbl').onclick = function () { openTablePicker(); };
    document.getElementById('cart-clear').onclick = function () {
      state.cart = [];
      saveCart();
      renderMenu();
      RF.closeModal();
      RF.toast('Cart cleared', 'ok');
    };
    body.querySelectorAll('[data-ci-dec]').forEach(function (b) {
      b.onclick = function () {
        var i = Number(b.dataset.ciDec);
        state.cart[i].quantity -= 1;
        if (state.cart[i].quantity <= 0) state.cart.splice(i, 1);
        saveCart(); renderMenu(); openCartModal();
      };
    });
    body.querySelectorAll('[data-ci-inc]').forEach(function (b) {
      b.onclick = function () {
        var i = Number(b.dataset.ciInc);
        state.cart[i].quantity += 1;
        saveCart(); renderMenu(); openCartModal();
      };
    });
    document.getElementById('cart-place').onclick = placeOrder;
  }

  async function placeOrder() {
    if (state.placingOrder || !state.cart.length) return;
    if (state.mode === 'DINE_IN' && !state.activeTable) {
      RF.toast('Please select your table first.', 'warn');
      openTablePicker();
      return;
    }
    state.placingOrder = true;
    var btn = document.getElementById('cart-place');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending to kitchen…'; }
    var note = (document.getElementById('cart-order-note') || {}).value || '';
    try {
      var res = await RF.api('/v1/orders', {
        method: 'POST',
        body: {
          type: state.mode,
          tableId: state.mode === 'DINE_IN' ? state.activeTable.id : undefined,
          sessionId: state.mode === 'DINE_IN' ? (state.sessionId || undefined) : undefined,
          guestName: state.mode === 'TAKEAWAY' ? (state.guestName || 'Guest') : undefined,
          notes: note.trim() || undefined,
          idempotencyKey: RF.idemKey('gord'),
          items: state.cart.map(function (c) {
            return {
              menuItemId: c.menuItemId,
              quantity: c.quantity,
              selectedModifiers: (c.selectedModifiers || []).map(function (m) {
                return { groupId: m.groupId, optionId: m.optionId };
              }),
              specialInstructions: c.specialInstructions || undefined,
            };
          }),
        },
      });
      var ord = res.order;
      if (state.mode === 'DINE_IN' && ord.sessionId) {
        state.sessionId = ord.sessionId;
      } else if (state.mode === 'TAKEAWAY') {
        state.lookedUpOrders.unshift(ord);
      }
      state.cart = [];
      saveCart();
      renderMenu();
      RF.closeModal();
      RF.toast('Order ' + ord.orderNumber + ' sent to the kitchen!', 'ok');
      announce('Order ' + ord.orderNumber + ' placed.');
      await loadOrders();
      await loadBill();
      switchTab('orders');
    } catch (e) {
      RF.toast(e.message, 'err');
      if (btn) { btn.disabled = false; btn.textContent = 'Retry Order'; }
    } finally {
      state.placingOrder = false;
    }
  }

  async function loadOrders() {
    try {
      var list = [];
      if (state.mode === 'DINE_IN' && state.activeTable) {
        var r = await RF.api('/v1/orders?tableId=' + encodeURIComponent(state.activeTable.id));
        list = r.orders || [];
      }
      var seen = {};
      var merged = [];
      list.concat(state.lookedUpOrders).forEach(function (o) {
        if (!seen[o.id]) {
          seen[o.id] = true;
          merged.push(o);
        }
      });
      state.orders = merged;
      var activeCount = state.orders.filter(function (o) {
        return ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].indexOf(o.status) >= 0;
      }).length;
      var b = document.getElementById('badge-orders');
      b.textContent = String(activeCount);
      b.classList.toggle('hidden', activeCount === 0);
      renderOrders();
    } catch (e) {}
  }

  function stepIndex(status) {
    if (status === 'PENDING' || status === 'ACCEPTED') return 0;
    if (status === 'PREPARING') return 1;
    if (status === 'READY') return 2;
    if (status === 'SERVED' || status === 'COMPLETED') return 3;
    return -1;
  }

  function renderOrders() {
    var el = document.getElementById('orders-list');
    if (!state.orders.length) {
      el.innerHTML = '<div class="empty-state"><strong>No active orders yet</strong><p class="small">Place an order from the Menu tab or enter a takeaway order number above to track it live.</p></div>';
      return;
    }
    var labels = ['Accepted', 'Preparing', 'Ready', 'Served'];
    el.innerHTML = state.orders.map(function (o) {
      var idx = stepIndex(o.status);
      var tl = o.status === 'CANCELLED' ? '' : '<div class="timeline" aria-label="Order progress">' + labels.map(function (lbl, i) {
        var cls = i < idx ? 'done' : i === idx ? 'active' : '';
        return '<div class="tl-step ' + cls + '"><div class="tl-bar"></div><div class="tl-lbl">' + lbl + '</div></div>';
      }).join('') + '</div>';
      var itemsHtml = (o.items || []).map(function (i) {
        var mods = (i.selectedModifiers || []).map(function (m) { return m.label; }).join(', ');
        return '<div class="row-between small" style="padding:5px 0;border-bottom:1px solid var(--border);">' +
          '<div><strong>' + i.quantity + '×</strong> ' + esc(i.nameSnapshot) + (mods ? ' <span class="xs muted">(' + esc(mods) + ')</span>' : '') + '</div>' +
          '<span class="badge ' + (i.status === 'READY' || i.status === 'SERVED' ? 'badge-success' : i.status === 'PREPARING' ? 'badge-warning' : i.status === 'CANCELLED' ? 'badge-danger' : '') + '">' + esc(i.status) + '</span>' +
        '</div>';
      }).join('');
      return '<article class="card stack-sm ' + (o.status === 'READY' ? 'card-ready' : '') + '">' +
        '<div class="row-between">' +
          '<div class="row"><strong class="mono" style="font-size:1.15rem;">' + esc(o.orderNumber) + '</strong>' +
            '<span class="badge">' + esc(o.type === 'TAKEAWAY' ? ('Takeaway' + (o.guestName ? ' • ' + o.guestName : '')) : ('Table ' + (o.tableCode || ''))) + '</span>' +
          '</div>' +
          RF.orderStatusBadge(o.status) +
        '</div>' +
        (o.status === 'READY' ? '<div class="callout-banner success small"><strong>Your order is ready!</strong><span>' + (o.type === 'TAKEAWAY' ? 'Please collect it at the counter.' : 'Our team is bringing it to your table.') + '</span></div>' : '') +
        tl +
        '<div class="stack-xs">' + itemsHtml + '</div>' +
        '<div class="row-between xs muted">' +
          '<span>Placed ' + RF.timeAgo(o.placedAt) + '</span>' +
          '<strong class="mono small" style="color:var(--ink);">' + money(o.totalMinor, state.currency) + '</strong>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function renderBellGrid() {
    var grid = document.getElementById('bell-grid');
    grid.innerHTML = BELL_OPTIONS.map(function (b) {
      var active = state.requests.some(function (r) { return r.type === b.type && ['RESOLVED', 'CANCELLED'].indexOf(r.status) < 0; });
      return '<button type="button" class="bell-btn ' + (b.priority === 'URGENT' ? 'urgent' : active ? 'active-req' : '') + '" data-bell="' + b.type + '">' +
        '<span class="bell-icon-wrap">' + RF.icon(b.icon, 'lg') + '</span>' +
        '<span>' + esc(b.label) + '</span>' +
        (active ? '<span class="badge badge-info">Active</span>' : b.priority === 'URGENT' ? '<span class="badge badge-danger">Urgent</span>' : '') +
      '</button>';
    }).join('');
    grid.querySelectorAll('[data-bell]').forEach(function (btn) {
      btn.onclick = function () { raiseRequest(btn.dataset.bell); };
    });
  }

  async function raiseRequest(type) {
    if (!state.activeTable) {
      RF.toast('Please pick your dine-in table first.', 'warn');
      openTablePicker();
      return;
    }
    var note = (document.getElementById('bell-note').value || '').trim();
    try {
      var res = await RF.api('/v1/requests', {
        method: 'POST',
        body: { tableId: state.activeTable.id, sessionId: state.sessionId || undefined, type: type, note: note || undefined },
      });
      document.getElementById('bell-note').value = '';
      RF.toast(res.deduplicated ? 'Your request is already queued — help is on the way!' : 'Alert sent to our team!', 'ok');
      await loadRequests();
    } catch (e) {
      RF.toast(e.message, 'err');
    }
  }

  async function loadRequests() {
    if (!state.activeTable) {
      state.requests = [];
      renderBellGrid();
      renderRequests();
      return;
    }
    try {
      var r = await RF.api('/v1/requests?tableId=' + encodeURIComponent(state.activeTable.id));
      state.requests = r.requests || [];
      var b = document.getElementById('badge-help');
      b.textContent = String(state.requests.length);
      b.classList.toggle('hidden', state.requests.length === 0);
      renderBellGrid();
      renderRequests();
    } catch (e) {}
  }

  function renderRequests() {
    var el = document.getElementById('requests-list');
    if (!state.requests.length) {
      el.innerHTML = '<div class="empty-state small">No open requests for this table.</div>';
      return;
    }
    el.innerHTML = state.requests.map(function (r) {
      var meta = BELL_OPTIONS.find(function (b) { return b.type === r.type; }) || { label: r.type };
      var badgeCls = r.status === 'ESCALATED' ? 'badge-danger' : r.status === 'ACKNOWLEDGED' || r.status === 'IN_PROGRESS' ? 'badge-info' : 'badge-warning';
      return '<div class="card card-tight row-between">' +
        '<div class="stack-xs">' +
          '<strong class="small">' + esc(meta.label) + '</strong>' +
          (r.note ? '<span class="xs muted">“' + esc(r.note) + '”</span>' : '') +
          '<span class="xs muted">' + (r.assignedStaffName ? ('Handled by ' + esc(r.assignedStaffName)) : 'Sent ' + RF.timeAgo(r.createdAt)) + '</span>' +
        '</div>' +
        '<span class="badge ' + badgeCls + '">' + esc(r.status.replace('_', ' ')) + '</span>' +
      '</div>';
    }).join('');
  }

  async function loadBill() {
    var sid = state.sessionId || (state.activeTable ? state.activeTable.currentSessionId : null);
    if (!sid) {
      state.billData = null;
      renderBill();
      return;
    }
    try {
      state.billData = await RF.api('/v1/bills/session/' + encodeURIComponent(sid));
      renderBill();
    } catch (e) {
      state.billData = null;
      renderBill();
    }
  }

  function renderBill() {
    var el = document.getElementById('bill-content');
    var invLink = document.getElementById('invoice-link');
    if (!state.billData || !state.billData.bill || !(state.billData.bill.lineItems || []).length) {
      invLink.classList.add('hidden');
      el.innerHTML = '<div class="empty-state"><strong>No bill yet</strong><p class="small">Place an order from the Menu tab to generate your live itemized bill.</p></div>';
      return;
    }
    var bill = state.billData.bill;
    var cur = state.billData.currency || state.currency;
    var promos = state.billData.availablePromos || [];
    var upiId = state.billData.upiId || 'rasoiflow@upi';
    invLink.href = '/invoice/' + encodeURIComponent(bill.id);
    invLink.classList.remove('hidden');

    if (bill.status === 'PAID') {
      el.innerHTML =
        '<div class="card card-ready stack">' +
          '<div class="row-between"><h3>Payment Complete</h3><span class="badge badge-success">Paid</span></div>' +
          '<p class="small muted">Thank you for dining at ' + esc(document.getElementById('branch-title').textContent) + '! Total settled: <strong class="mono">' + money(bill.paidMinor, cur) + '</strong></p>' +
          '<a class="btn btn-secondary" href="/invoice/' + encodeURIComponent(bill.id) + '" target="_blank" rel="noopener">Open GST Receipt</a>' +
        '</div>';
      return;
    }

    var baseDue = Math.max(0, bill.totalMinor - bill.tipMinor - bill.paidMinor);
    var tipMinor = Math.round(bill.subtotalMinor * (state.tipPct / 100));
    var grandPay = baseDue + tipMinor;
    var perPerson = Math.ceil(grandPay / state.splitCount);
    var pendingPay = (state.billData.payments || []).find(function (p) { return p.status === 'INITIATED'; });
    var upiQrUrl = '/v1/qr/upi?tableCode=' + encodeURIComponent(bill.tableCode) + '&amountMinor=' + Math.max(100, grandPay);

    var linesHtml = (bill.lineItems || []).map(function (li) {
      return '<div class="row-between small" style="padding:6px 0;border-bottom:1px solid var(--border);">' +
        '<div><strong>' + li.quantity + '×</strong> ' + esc(li.itemName) + (li.modifiers ? ' <span class="xs muted">(' + esc(li.modifiers) + ')</span>' : '') + '</div>' +
        '<span class="mono tabular">' + money(li.lineTotalMinor, cur) + '</span>' +
      '</div>';
    }).join('');

    var promoChips = promos.map(function (p) {
      return '<button type="button" class="chip" data-promo="' + esc(p.code) + '">Apply ' + esc(p.code) + '</button>';
    }).join('');

    el.innerHTML =
      '<div class="card stack">' +
        '<div class="row-between"><h3>Table ' + esc(bill.tableCode) + ' Folio</h3><span class="badge badge-warning">' + esc(bill.status.replace('_', ' ')) + '</span></div>' +
        '<div class="stack-xs">' + linesHtml + '</div>' +
        '<div class="stack-xs small">' +
          '<div class="row-between"><span class="muted">Subtotal</span><span class="mono tabular">' + money(bill.subtotalMinor, cur) + '</span></div>' +
          (bill.discountMinor > 0 ? '<div class="row-between text-success"><span>Discount (' + esc(bill.promoCode || bill.discountReason || 'Promo') + ')</span><span class="mono tabular">-' + money(bill.discountMinor, cur) + '</span></div>' : '') +
          (bill.serviceChargeMinor > 0 ? '<div class="row-between"><span class="muted">Service Charge</span><span class="mono tabular">' + money(bill.serviceChargeMinor, cur) + '</span></div>' : '') +
          '<div class="row-between"><span class="muted">GST (' + (state.billData.taxRateBps / 100) + '%)</span><span class="mono tabular">' + money(bill.taxMinor, cur) + '</span></div>' +
          (tipMinor > 0 ? '<div class="row-between"><span class="muted">Tip (' + state.tipPct + '%)</span><span class="mono tabular">' + money(tipMinor, cur) + '</span></div>' : '') +
          '<div class="row-between" style="font-size:1.15rem;font-weight:700;padding-top:8px;border-top:1px solid var(--border);"><span>Amount Due</span><span class="mono tabular">' + money(grandPay, cur) + '</span></div>' +
        '</div>' +
      '</div>' +

      '<div class="card stack-sm">' +
        '<h3 style="font-size:1rem;">Promo Code</h3>' +
        '<div class="row">' +
          '<input id="promo-input" class="input grow" placeholder="Enter promo code" value="' + esc(bill.promoCode || '') + '" />' +
          '<button type="button" class="btn btn-secondary" id="btn-apply-promo">Apply</button>' +
        '</div>' +
        (promoChips ? '<div class="row">' + promoChips + '</div>' : '') +
      '</div>' +

      '<div class="card stack-sm">' +
        '<div class="row-between"><h3 style="font-size:1rem;">Add Tip &amp; Split Bill</h3><span class="mono small bold">' + (state.splitCount > 1 ? money(perPerson, cur) + ' / person' : 'Single payer') + '</span></div>' +
        '<div class="row" role="group" aria-label="Tip percentage">' +
          [0, 5, 10, 15].map(function (pct) {
            return '<button type="button" class="chip ' + (state.tipPct === pct ? 'active' : '') + '" data-tip="' + pct + '">' + (pct === 0 ? 'No Tip' : pct + '%') + '</button>';
          }).join('') +
        '</div>' +
        '<div class="row" style="gap:10px;">' +
          '<label for="split-select" class="small muted">Split equally:</label>' +
          '<select id="split-select" class="select select-inline">' +
            [1, 2, 3, 4, 5, 6, 8].map(function (n) {
              return '<option value="' + n + '" ' + (state.splitCount === n ? 'selected' : '') + '>' + (n === 1 ? '1 person' : n + ' ways') + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
      '</div>' +

      (pendingPay ? '<div class="callout-banner warn small"><div><strong>Payment pending cashier confirmation</strong><div class="xs">' + esc(pendingPay.provider) + ' • ' + money(pendingPay.amountMinor, cur) + '</div></div><span class="badge badge-warning">Verifying</span></div>' : '') +

      '<div class="card stack">' +
        '<h3 style="font-size:1rem;">Choose Payment Method</h3>' +
        '<div class="row" role="group" aria-label="Payment method">' +
          [
            { id: 'UPI_QR', label: 'UPI QR' },
            { id: 'CARD_GATEWAY', label: 'Card' },
            { id: 'CASH', label: 'Cash at Counter' },
            { id: 'MOCK', label: 'Instant Demo Pay' },
          ].map(function (pm) {
            return '<button type="button" class="chip chip-accent ' + (state.payMethod === pm.id ? 'active' : '') + '" data-paymethod="' + pm.id + '">' + pm.label + '</button>';
          }).join('') +
        '</div>' +
        (state.payMethod === 'UPI_QR' ?
          '<div class="row" style="gap:16px;align-items:center;">' +
            '<div class="qr-box"><img src="' + upiQrUrl + '" width="160" height="160" alt="UPI payment QR code for ' + money(grandPay, cur) + '" /></div>' +
            '<div class="stack-xs grow">' +
              '<strong class="small">Scan with GPay, PhonePe, Paytm or BHIM</strong>' +
              '<span class="mono xs muted">UPI ID: ' + esc(upiId) + '</span>' +
              '<div class="row" style="margin-top:4px;"><button type="button" class="btn btn-secondary btn-sm" id="btn-copy-upi">' + RF.icon('copy', 'sm') + ' Copy UPI ID</button></div>' +
            '</div>' +
          '</div>' : '') +
        '<button type="button" class="btn btn-success btn-lg btn-block" id="btn-pay-now">' +
          (state.payMethod === 'MOCK' ? 'Complete Demo Payment • ' : state.payMethod === 'CASH' ? 'Confirm Cash Payment • ' : 'I Have Paid / Request Confirm • ') +
          money(grandPay, cur) +
        '</button>' +
      '</div>';

    el.querySelectorAll('[data-tip]').forEach(function (b) {
      b.onclick = function () { state.tipPct = Number(b.dataset.tip); renderBill(); };
    });
    el.querySelectorAll('[data-paymethod]').forEach(function (b) {
      b.onclick = function () { state.payMethod = b.dataset.paymethod; renderBill(); };
    });
    el.querySelectorAll('[data-promo]').forEach(function (b) {
      b.onclick = function () {
        document.getElementById('promo-input').value = b.dataset.promo;
        applyPromo(bill.id, b.dataset.promo);
      };
    });
    document.getElementById('split-select').onchange = function (e) {
      state.splitCount = Number(e.target.value);
      renderBill();
    };
    document.getElementById('btn-apply-promo').onclick = function () {
      applyPromo(bill.id, document.getElementById('promo-input').value);
    };
    var copyBtn = document.getElementById('btn-copy-upi');
    if (copyBtn) copyBtn.onclick = function () { RF.copyText(upiId, 'UPI ID'); };
    document.getElementById('btn-pay-now').onclick = function () { payNow(bill.id, tipMinor); };
  }

  async function applyPromo(billId, code) {
    code = (code || '').trim().toUpperCase();
    if (!code) { RF.toast('Enter a promo code first', 'warn'); return; }
    try {
      await RF.api('/v1/bills/' + encodeURIComponent(billId) + '/discount', {
        method: 'POST',
        body: { promoCode: code },
      });
      RF.toast('Promo ' + code + ' applied!', 'ok');
      await loadBill();
    } catch (e) {
      RF.toast(e.message, 'err');
    }
  }

  async function payNow(billId, tipMinor) {
    try {
      var res = await RF.api('/v1/bills/' + encodeURIComponent(billId) + '/pay', {
        method: 'POST',
        body: {
          provider: state.payMethod,
          tipMinor: tipMinor,
          splitMode: state.splitCount > 1 ? 'EQUAL' : 'NONE',
          splitCount: state.splitCount,
        },
      });
      if (res.bill.status === 'PAID') {
        RF.toast('Payment received — thank you for dining with us!', 'ok');
      } else {
        RF.toast('Payment submitted — our cashier will confirm shortly.', 'ok');
      }
      await loadBill();
    } catch (e) {
      RF.toast(e.message, 'err');
    }
  }

  function renderStarPickers() {
    document.querySelectorAll('[data-star-group]').forEach(function (group) {
      var key = group.dataset.starGroup;
      var val = state.stars[key] || 5;
      group.innerHTML = [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" class="star-btn ' + (n <= val ? 'on' : '') + '" data-star="' + n + '" role="radio" aria-checked="' + (n === val ? 'true' : 'false') + '" aria-label="' + n + ' out of 5 stars">★</button>';
      }).join('');
      group.querySelectorAll('button').forEach(function (btn) {
        btn.onclick = function () {
          state.stars[key] = Number(btn.dataset.star);
          renderStarPickers();
        };
      });
    });
  }

  function connectRealtime() {
    var rooms = ['global', 'display:menu'];
    if (state.activeTable) rooms.push('table:' + state.activeTable.id);
    state.ws = RF.connectWS({
      rooms: rooms,
      onEvent: RF.debounce(async function (evName) {
        if (evName.indexOf('menu.') === 0 || evName === 'settings.updated') {
          var m = await RF.api('/v1/menu');
          state.categories = m.categories || [];
          state.items = m.items || [];
          state.serviceOpen = m.serviceOpen !== false;
          document.getElementById('service-closed-banner').classList.toggle('hidden', state.serviceOpen);
          renderCatPills();
          renderMenu();
        }
        if (evName.indexOf('order.') === 0) {
          await loadOrders();
          await loadBill();
        }
        if (evName.indexOf('request.') === 0) {
          await loadRequests();
        }
        if (evName.indexOf('bill.') === 0) {
          await loadBill();
        }
      }, 250),
    });
  }

  // Bind controls
  document.querySelectorAll('.cust-tab').forEach(function (btn) {
    btn.onclick = function () { switchTab(btn.dataset.tab); };
  });
  document.getElementById('btn-table-picker').onclick = openTablePicker;
  document.getElementById('floating-cart').onclick = openCartModal;
  document.getElementById('mode-dinein').onclick = function () {
    state.mode = 'DINE_IN';
    updateTableHeader();
    loadCart();
  };
  document.getElementById('mode-takeaway').onclick = function () {
    state.mode = 'TAKEAWAY';
    updateTableHeader();
    loadCart();
  };
  document.getElementById('takeaway-guest-name').oninput = function (e) {
    state.guestName = e.target.value;
    localStorage.setItem('rf_guest_name', state.guestName);
  };
  document.getElementById('menu-search').oninput = RF.debounce(function (e) {
    state.search = e.target.value;
    renderMenu();
  }, 150);
  document.getElementById('btn-clear-filters').onclick = function () {
    state.search = '';
    state.diet = 'ALL';
    state.category = 'ALL';
    document.getElementById('menu-search').value = '';
    document.querySelectorAll('#diet-filters .chip').forEach(function (c) {
      c.classList.toggle('active', c.dataset.diet === 'ALL');
    });
    renderCatPills();
    renderMenu();
  };
  document.querySelectorAll('#diet-filters .chip').forEach(function (c) {
    c.onclick = function () {
      state.diet = c.dataset.diet;
      document.querySelectorAll('#diet-filters .chip').forEach(function (x) {
        x.classList.toggle('active', x === c);
      });
      renderMenu();
    };
  });
  document.getElementById('btn-refresh-orders').onclick = loadOrders;
  document.getElementById('btn-lookup-order').onclick = async function () {
    var q = (document.getElementById('lookup-order-num').value || '').trim().replace(/^#/, '');
    if (!q) return;
    try {
      var res = await RF.api('/v1/orders?orderNumber=' + encodeURIComponent(q));
      if (!res.orders || !res.orders.length) {
        RF.toast('Order #' + q + ' not found.', 'warn');
        return;
      }
      state.lookedUpOrders = res.orders.concat(state.lookedUpOrders);
      await loadOrders();
      RF.toast('Loaded Order #' + q, 'ok');
    } catch (e) {
      RF.toast(e.message, 'err');
    }
  };
  document.getElementById('feedback-form').onsubmit = async function (ev) {
    ev.preventDefault();
    try {
      await RF.api('/v1/feedback', {
        method: 'POST',
        body: {
          tableId: state.activeTable ? state.activeTable.id : undefined,
          tableCode: state.mode === 'TAKEAWAY' ? 'Takeaway' : (state.activeTable ? state.activeTable.code : 'Guest'),
          sessionId: state.sessionId || undefined,
          rating: state.stars.rating,
          foodRating: state.stars.foodRating,
          serviceRating: state.stars.serviceRating,
          comment: (document.getElementById('feedback-comment').value || '').trim(),
        },
      });
      document.getElementById('feedback-comment').value = '';
      RF.toast('Thank you for your feedback!', 'ok');
    } catch (e) {
      RF.toast(e.message, 'err');
    }
  };

  initData().catch(function (err) {
    RF.toast('Failed to load restaurant data: ' + err.message, 'err');
  });
})();
