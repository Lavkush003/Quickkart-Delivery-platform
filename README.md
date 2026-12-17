# QuickBasket API

Backend API for QuickBasket, a quick-commerce app. Customers find stores near them,
browse products, place orders and pay by wallet, online payment or cash on delivery.
Store owners manage their prices, stock and opening status.

QuickBasket is a fictional company. This project was written for a backend developer
hiring assignment, and the assignment brief is in [`TASK.md`](./TASK.md).

## Tech stack

- Node.js 20+ and Express
- MongoDB 7 with Mongoose (single-node replica set, so transactions are available)
- Redis 7 (started by Docker Compose, available at `REDIS_URL`)
- Docker Compose for local services

## Getting started

### Prerequisites

- Node.js 20 or newer
- Docker Desktop (on Windows, use it with WSL 2)
- Git

### Setup

```bash
cp .env.example .env
docker compose up -d        # starts MongoDB and Redis
npm install
npm run seed                # loads sample data (about 15 seconds)
npm start                   # API on http://localhost:4000
```

Check it's running:

```bash
curl http://localhost:4000/health
```

## Scripts

| Command | Description |
|---|---|
| `npm start` | Start the API |
| `npm run dev` | Start the API and restart on file changes |
| `npm run seed` | Drop the database and load the sample data (the same data every time) |
| `npm run seed:small` | Load a smaller sample data set |
| `npm test` | Run the API contract tests (the API must be running) |
| `npm run bench` | Measure response times of the main APIs |
| `npm run gateway:webhook -- --order <id> --amount <amt>` | Send a signed test webhook, as the payment gateway would |

## Sample data

`npm run seed` creates about 3,000 stores in four cities, 80,000 products, 5,000 customers
and 150,000 past orders.

Password for every account: `password123`

| Phone | Role | Notes |
|---|---|---|
| 9000000001 | Customer | Many past orders |
| 9000000002 | Customer | A few past orders |
| 9000000003 | Customer | A few past orders |
| 8000000001 | Store owner | Store close to the test location |

Test location (Bengaluru): `lat=12.9716`, `lng=77.5946`

## Configuration

Set in `.env` (see `.env.example`):

| Variable | Description |
|---|---|
| `PORT` | API port (default `4000`) |
| `MONGO_URI` | MongoDB connection string |
| `REDIS_URL` | Redis connection string |
| `JWT_SECRET` | Secret used to sign login tokens |
| `GATEWAY_WEBHOOK_SECRET` | Secret the payment gateway uses to sign webhooks |
| `DELIVERY_RADIUS_KM` | Default delivery radius for stores without their own |

## Project structure

```
src/
  app.js              Express app and routes
  server.js           Starts the server
  config/             Environment config and MongoDB connection
  middleware/         Authentication (JWT) and error handling
  models/             Mongoose schemas
  modules/<name>/     <name>.routes.js (HTTP layer) and <name>.service.js (business logic)
  integrations/       Clients for third-party services: notifications, invoices, rider dispatch
                      (simulated in this repository)
  utils/              Shared helpers
scripts/              Seed data, benchmark, payment gateway simulator
test/                 API contract tests
```

### Data model

| Collection | Description |
|---|---|
| `users` | Customers, store owners and admins. A store is a user with `role: "vendor"`; its location, delivery radius and opening status are on the same document. |
| `categories` | Product categories |
| `products` | Products, each belonging to one store and one category |
| `inventories` | Stock count per product |
| `orders` | Orders with totals, payment method and payment status |
| `orderitems` | Line items of each order |
| `payments` | Payment events received from the payment gateway |
| `ledgerentries` | Amounts owed to stores |
| `wallettransactions` | Every change to a customer's wallet balance |

## API reference

Responses look like `{ "success": true, "data": ... }` or `{ "success": false, "message": "..." }`.

Log in with `POST /auth/login` and send the token as `Authorization: Bearer <token>`.

### Auth

| Method | Path | Body | Description |
|---|---|---|---|
| POST | `/auth/register` | `{ name, phone, password }` | Register a customer |
| POST | `/auth/login` | `{ phone, password }` | Returns `{ token, user }` |
| GET | `/auth/me` | | Current user |

### Discovery (no login needed)

| Method | Path | Description |
|---|---|---|
| GET | `/home?lat=&lng=` | Home screen: categories, up to 10 open nearby stores and 20 trending products |
| GET | `/stores/nearby?lat=&lng=` | Stores that deliver to this location, nearest first. A store delivers if the location is within that store's `storeRadiusKm`. |
| GET | `/stores/:storeId` | Store profile |
| GET | `/stores/:storeId/products?categoryId=&q=&sort=&page=&limit=` | Products of a store. `sort` is `popular` (default), `price_asc` or `price_desc`. |
| GET | `/products/:productId` | Product details |
| GET | `/categories` | Active categories with product counts |

### Orders (customer login)

| Method | Path | Body / query | Description |
|---|---|---|---|
| POST | `/orders` | `{ storeId, items: [{ productId, quantity, price }], paymentMethod, deliveryAddress: { line1, lat, lng } }` | Place an order. `paymentMethod` is `wallet`, `online` or `cod`. |
| GET | `/orders?page=&limit=` | | Order history, newest first |
| GET | `/orders/:orderId` | | Order details with items and payments |

### Payments

| Method | Path | Description |
|---|---|---|
| POST | `/payments/initiate` | Customer login. Body `{ orderId }` for an `online` order. Returns the amount and reference to pass to the gateway. |
| POST | `/payments/webhook` | Called by the payment gateway. Body `{ event, gatewayRef, orderId, amount }`, where `event` is `payment.success` or `payment.failed`. The gateway signs the raw body with HMAC-SHA256 using `GATEWAY_WEBHOOK_SECRET` and sends the hex digest in the `x-gateway-signature` header. |

When an online payment succeeds, the store is credited its share (the amount minus a 10%
commission) and the customer gets 5% cashback in their wallet.

### Store owner (store owner login)

| Method | Path | Body | Description |
|---|---|---|---|
| PATCH | `/vendor/store` | `{ isOpen }` | Open or close the store |
| PATCH | `/vendor/products/:productId` | `{ price?, mrp?, status? }` | Update a product |
| PUT | `/vendor/products/:productId/stock` | `{ stock }` | Set the stock count |

## Troubleshooting

- **Port 27017 or 6379 already in use:** stop your local MongoDB or Redis, or change the ports in `docker-compose.yml` and `.env`.
- **`npm test` fails with "login failed":** the API isn't running, or the database hasn't been seeded. Run `npm run seed`, then `npm start`.
- **Transactions fail with "replica set" errors:** wait about 10 seconds after `docker compose up -d` for MongoDB to finish starting, then try again.
