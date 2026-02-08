require('dotenv').config();
const express = require('express');
const { Client, Environment } = require('square');

const app = express();
const PORT = process.env.PORT || 3000;

// Square client – token must be in env (never commit)
const accessToken = process.env.SQUARE_ACCESS_TOKEN;
const isProduction = process.env.SQUARE_ENVIRONMENT === 'production';
if (!accessToken) {
  console.error('Missing SQUARE_ACCESS_TOKEN in environment. Create a .env file with SQUARE_ACCESS_TOKEN=your_token');
  process.exit(1);
}

const client = new Client({
  accessToken,
  environment: isProduction ? Environment.Production : Environment.Sandbox,
});

// Dashboard shows orders for this location only
const DASHBOARD_LOCATION_ID = process.env.SQUARE_LOCATION_ID || '2YBHG73CC70AV';
// Only show OPEN orders created in the last N days (Square’s UI hides older open orders)
const ACTIVE_ORDERS_DAYS = Math.max(1, parseInt(process.env.ACTIVE_ORDERS_DAYS || '7', 10));

app.use(express.json());
app.use(express.static('public'));

// JSON can't serialize BigInt (Square SDK sometimes returns these). Convert to number.
function bigIntReplacer(_, value) {
  if (typeof value === 'bigint') return Number(value);
  return value;
}

function sendJson(res, data) {
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(data, bigIntReplacer));
}

// Helper: fetch all pages of search results
async function searchAllOrders(locationIds, query) {
  const all = [];
  let cursor;
  do {
    const body = {
      locationIds,
      limit: 500,
      query,
      cursor,
    };
    const { result } = await client.ordersApi.searchOrders(body);
    if (result.orders && result.orders.length) all.push(...result.orders);
    cursor = result.cursor || null;
  } while (cursor);
  return all;
}

// Get today’s date range in RFC 3339 (UTC)
function getTodayRange() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return {
    startAt: `${y}-${m}-${d}T00:00:00Z`,
    endAt: `${y}-${m}-${d}T23:59:59.999Z`,
  };
}

// Active orders: only OPEN orders created in the last N days (matches Square UI)
function getActiveOrdersRange(days) {
  const n = days != null ? Math.min(90, Math.max(1, parseInt(days, 10) || ACTIVE_ORDERS_DAYS)) : ACTIVE_ORDERS_DAYS;
  const end = new Date();
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - n);
  return {
    startAt: start.toISOString(),
    endAt: end.toISOString(),
  };
}

function parseActiveOrdersDays(queryParam) {
  const n = parseInt(queryParam, 10);
  if (!Number.isFinite(n) || n < 1) return ACTIVE_ORDERS_DAYS;
  return Math.min(90, Math.max(1, n));
}

// Count items from orders: { itemName: totalQuantity }
function countItemsFromOrders(orders) {
  const byName = {};
  for (const order of orders) {
    const items = order.lineItems || [];
    for (const line of items) {
      const name = line.name || 'Unknown item';
      const qty = Number(line.quantity) || 0;
      byName[name] = (byName[name] || 0) + qty;
    }
  }
  return byName;
}

// GET /api/locations – list locations (used for order search)
app.get('/api/locations', async (req, res) => {
  try {
    const { result } = await client.locationsApi.listLocations();
    const locations = (result.locations || []).filter((loc) => loc.status === 'ACTIVE');
    sendJson(res,{ locations: locations.map((l) => ({ id: l.id, name: l.name })) });
  } catch (e) {
    console.error('Locations error:', e.message);
    res.status(500);
    sendJson(res, { error: e.message || 'Failed to list locations' });
  }
});

// GET /api/orders/active – OPEN orders created in last N days (this location only). ?activeOrdersDays=7
app.get('/api/orders/active', async (req, res) => {
  try {
    const days = parseActiveOrdersDays(req.query.activeOrdersDays);
    const { startAt, endAt } = getActiveOrdersRange(days);
    const orders = await searchAllOrders([DASHBOARD_LOCATION_ID], {
      filter: {
        stateFilter: { states: ['OPEN'] },
        dateTimeFilter: { createdAt: { startAt, endAt } },
      },
      sort: { sortField: 'CREATED_AT', sortOrder: 'DESC' },
    });
    sendJson(res,{ orders });
  } catch (e) {
    console.error('Active orders error:', e.message);
    res.status(500);
    sendJson(res, { error: e.message || 'Failed to fetch active orders' });
  }
});

// GET /api/orders/completed-today – COMPLETED orders closed today (this location only)
app.get('/api/orders/completed-today', async (req, res) => {
  try {
    const { startAt, endAt } = getTodayRange();
    const orders = await searchAllOrders([DASHBOARD_LOCATION_ID], {
      filter: {
        stateFilter: { states: ['COMPLETED'] },
        dateTimeFilter: {
          closedAt: { startAt, endAt },
        },
      },
      sort: { sortField: 'CLOSED_AT', sortOrder: 'DESC' },
    });
    sendJson(res,{ orders });
  } catch (e) {
    console.error('Completed-today orders error:', e.message);
    res.status(500);
    sendJson(res, { error: e.message || 'Failed to fetch completed orders' });
  }
});

// GET /api/dashboard – aggregated counts for production (this location only). ?activeOrdersDays=7
app.get('/api/dashboard', async (req, res) => {
  try {
    const locationIds = [DASHBOARD_LOCATION_ID];
    const days = parseActiveOrdersDays(req.query.activeOrdersDays);
    const { startAt: activeStart, endAt: activeEnd } = getActiveOrdersRange(days);
    const [activeOrders, completedTodayOrders] = await Promise.all([
      searchAllOrders(locationIds, {
        filter: {
          stateFilter: { states: ['OPEN'] },
          dateTimeFilter: { createdAt: { startAt: activeStart, endAt: activeEnd } },
        },
        sort: { sortField: 'CREATED_AT', sortOrder: 'DESC' },
      }),
      (async () => {
        const { startAt, endAt } = getTodayRange();
        return searchAllOrders(locationIds, {
          filter: {
            stateFilter: { states: ['COMPLETED'] },
            dateTimeFilter: { closedAt: { startAt, endAt } },
          },
          sort: { sortField: 'CLOSED_AT', sortOrder: 'DESC' },
        });
      })(),
    ]);

    const goneOut = countItemsFromOrders(completedTodayOrders);
    const pending = countItemsFromOrders(activeOrders);
    const totalToProduce = { ...goneOut };
    for (const [name, qty] of Object.entries(pending)) {
      totalToProduce[name] = (totalToProduce[name] || 0) + qty;
    }

    sendJson(res,{
      activeOrders,
      completedTodayOrders,
      summary: {
        totalToProduce,
        goneOut,
        pending,
        totalOrdersActive: activeOrders.length,
        totalOrdersCompletedToday: completedTodayOrders.length,
      },
    });
  } catch (e) {
    console.error('Dashboard error:', e.message);
    res.status(500);
    sendJson(res, { error: e.message || 'Failed to build dashboard' });
  }
});

app.listen(PORT, () => {
  console.log(`Pretzel Dash running at http://localhost:${PORT}`);
});
