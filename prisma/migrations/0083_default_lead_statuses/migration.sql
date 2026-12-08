-- Default lead-status template (global, editable by the office manager).
-- Idempotent: safe to re-run. Seeds the current hardcoded defaults once so
-- behavior is preserved for new clients created after this migration.

CREATE TABLE IF NOT EXISTS "DefaultLeadStatus" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#64748b',
  "order" INTEGER NOT NULL DEFAULT 0,
  "systemKind" TEXT NOT NULL DEFAULT 'new',
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DefaultLeadStatus_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DefaultLeadStatus_name_key" ON "DefaultLeadStatus"("name");
CREATE INDEX IF NOT EXISTS "DefaultLeadStatus_order_idx" ON "DefaultLeadStatus"("order");

-- Seed the current defaults only when the template is still empty.
INSERT INTO "DefaultLeadStatus" ("id", "name", "color", "order", "systemKind", "isDefault")
SELECT v."id", v."name", v."color", v."order", v."systemKind", v."isDefault"
FROM (VALUES
  ('dls_seed_new',        'חדש',         '#38bdf8', 0, 'new',         true),
  ('dls_seed_inprogress', 'בטיפול',      '#f59e0b', 1, 'in_progress', false),
  ('dls_seed_meeting',    'נקבעה פגישה', '#a78bfa', 2, 'in_progress', false),
  ('dls_seed_purchase',   'בקשת רכישה',  '#fb923c', 3, 'in_progress', false),
  ('dls_seed_won',        'עסקה',        '#34d399', 4, 'won',         false),
  ('dls_seed_lost',       'אבוד',        '#f87171', 5, 'lost',        false)
) AS v("id", "name", "color", "order", "systemKind", "isDefault")
WHERE NOT EXISTS (SELECT 1 FROM "DefaultLeadStatus");
