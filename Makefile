.PHONY: install dev demo test e2e lint typecheck verify

install: ## Install exact versions from the lockfile
	cd client && npm ci && npx playwright install chromium

dev: ## Run for development, at http://127.0.0.1:5173 (no service worker)
	cd client && npm run dev

demo: ## Run the production build, at http://127.0.0.1:4173
	cd client && npm run build && npm run preview

test: ## Unit tests
	cd client && npm test

e2e: ## Browser test against the production build
	cd client && npm run build && npm run e2e

lint:
	cd client && npm run lint

typecheck:
	cd client && npm run typecheck

verify: lint typecheck test e2e
