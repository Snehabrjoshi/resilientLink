.PHONY: install db api dev demo test partition mutation-check e2e demo-recording lint typecheck verify

PYTHON := .venv/bin/python

install: ## Install exact versions from the lockfiles
	cd client && npm ci && npx playwright install chromium
	cd server && python3.13 -m venv .venv && $(PYTHON) -m pip install -q -r requirements-dev.txt

db: ## Start Postgres, at 127.0.0.1:5433. The tests use their own databases inside it
	docker compose up -d --wait db

api: ## Start Postgres and the API, at http://127.0.0.1:8000
	docker compose up -d --build --wait

dev: api ## Run for development, at http://127.0.0.1:5173 (no service worker)
	cd client && npm run dev

demo: api ## Run the production build, at http://127.0.0.1:4173
	cd client && npm run build && npm run preview

test: db ## Unit and integration tests
	cd server && $(PYTHON) -m pytest -q tests/unit tests/integration
	cd client && npm test

partition: db ## 200 random trials. Repeat one with: make partition TRIAL=17
	cd server && TRIAL=$(TRIAL) $(PYTHON) -m pytest -q tests/partition/test_partition.py

mutation-check: db ## Confirm that the partition suite catches broken variants
	cd server && $(PYTHON) -m pytest -v -s tests/partition/test_mutations.py

e2e: db ## Browser tests against the production build
	cd client && npm run e2e

demo-recording: db ## Make docs/demo.gif from the two-person demo test
	cd client && RECORD_DEMO=1 npm run e2e -- demo.spec.ts
	server/$(PYTHON) scripts/demo_gif.py

lint:
	cd server && $(PYTHON) -m ruff check . ../scripts && $(PYTHON) -m ruff format --check . ../scripts
	cd client && npm run lint

typecheck:
	cd server && $(PYTHON) -m mypy
	cd client && npm run typecheck

verify: lint typecheck test partition mutation-check e2e
