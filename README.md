TOMATO - FOOD DELIVERY BACKEND

A scalable food delivery backend with automated rider dispatch and real-time delivery tracking.

Technology Stack
Node.js
TypeScript
Express.js
PostgreSQL
PostGIS
Redis
BullMQ
JWT Authentication
Server-Sent Events
Swagger / OpenAPI
Docker
Core Features
Customer, restaurant, rider and admin authentication
Idempotent order creation
Order state machine
Secure payment webhook verification
Asynchronous rider dispatch
Nearest rider assignment
Rider capacity management
Real-time GPS tracking
Delivery ETA updates
AI-powered customer support
Integration testing
API Endpoints
POST /api/orders
POST /api/orders/:id/status
POST /api/riders/:id/location
POST /api/riders/:id/offers/:offerId/accept
GET /api/riders/:id/offers
GET /api/orders/:id
GET /api/orders/:id/track
POST /api/payments/webhook
POST /api/support/ask
POST /api/eval/actors
Documentation

Swagger UI: /docs

Development

The project uses Docker, PostgreSQL and Redis.

Configuration instructions will be provided in the project setup documentation.

Author

Tomato Backend Project
