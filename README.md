# Pretzel Dash

A simple web dashboard that uses the Square API to show **active orders**, **completed orders for the day**, and **production counts**: how much to produce, how many items have gone out, and how many are still pending.

## What you need

- **Square API Access Token** (and optionally Application ID). Get them from [Square Developer Dashboard](https://developer.squareup.com/apps) → your app → Credentials.

## Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure credentials**

   Copy the example env file and add your token:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and set:

   - `SQUARE_ACCESS_TOKEN` — your Square API **access token** (production or sandbox).

   Optional:

   - `SQUARE_ENVIRONMENT=production` — use live data. If omitted, the app uses **sandbox**.
   - `PORT=3000` — server port (default 3000).

3. **Run the server**

   ```bash
   npm start
   ```

   Open **http://localhost:3000** in your browser.

## What the dashboard shows

- **Active orders** — all OPEN orders (pending to be fulfilled).
- **Completed today** — orders that were completed (closed) today.
- **By product** — for each line item:
  - **To produce** — total quantity (completed today + active).
  - **Gone out** — quantity from orders completed today.
  - **Pending** — quantity from active orders.
- **Order lists** — active orders and completed-today orders with line items.

Data is pulled from **all active locations** in your Square account. Use **Refresh** to reload.

## Security

- Keep your **access token** only in `.env`. Do not commit `.env` or put the token in frontend code.
- This app runs the Square API from the server; the browser never sees your token.

## Square permissions

Your Square app needs at least:

- **Orders – Read** (to search and list orders).
- **Merchant profile – Read** (to list locations).

If you see permission errors, enable these in the [Square Developer Dashboard](https://developer.squareup.com/apps) for your application.
