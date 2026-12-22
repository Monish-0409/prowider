-- Core schema. The database itself enforces the rules that must never break:
-- uniqueness, quota ceilings and "all three assignments or none".

CREATE TABLE services (
  id    integer PRIMARY KEY,
  name  text NOT NULL UNIQUE
);

CREATE TABLE providers (
  id             integer PRIMARY KEY,
  name           text NOT NULL UNIQUE,
  email          text NOT NULL UNIQUE,
  is_active      boolean NOT NULL DEFAULT true,
  monthly_quota  integer NOT NULL DEFAULT 10 CHECK (monthly_quota >= 0)
);

CREATE TABLE provider_services (
  provider_id  integer NOT NULL REFERENCES providers(id),
  service_id   integer NOT NULL REFERENCES services(id),
  PRIMARY KEY (provider_id, service_id)
);

-- Allocation rules are data, not code. The foreign key guarantees a rule can
-- only name a provider that actually offers the service.
CREATE TABLE allocation_rules (
  service_id   integer NOT NULL,
  provider_id  integer NOT NULL,
  role         text NOT NULL CHECK (role IN ('mandatory', 'rotation')),
  position     integer NOT NULL,
  PRIMARY KEY (service_id, provider_id),
  UNIQUE (service_id, role, position),
  FOREIGN KEY (provider_id, service_id) REFERENCES provider_services(provider_id, service_id)
);

-- Where each service's rotation got to. Stored, so it survives restarts.
CREATE TABLE rotation_state (
  service_id     integer PRIMARY KEY REFERENCES services(id),
  last_position  integer NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leads (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name   text NOT NULL CHECK (length(customer_name) BETWEEN 2 AND 100),
  mobile          text NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  city            text NOT NULL CHECK (length(city) BETWEEN 2 AND 80),
  service_id      integer NOT NULL REFERENCES services(id),
  description     text NOT NULL CHECK (length(description) BETWEEN 5 AND 1000),
  source          text NOT NULL DEFAULT 'form' CHECK (source IN ('form', 'test')),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'assigned')),
  pending_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  assigned_at     timestamptz,
  CONSTRAINT leads_mobile_service_unique UNIQUE (mobile, service_id),
  CONSTRAINT leads_status_consistent CHECK (
    (status = 'assigned' AND assigned_at IS NOT NULL AND pending_reason IS NULL) OR
    (status = 'pending'  AND assigned_at IS NULL     AND pending_reason IS NOT NULL)
  )
);
CREATE INDEX leads_pending_idx ON leads (id) WHERE status = 'pending';

CREATE TABLE subscriptions (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id   integer NOT NULL REFERENCES providers(id),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'active', 'failed', 'superseded')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  activated_at  timestamptz,
  expires_at    timestamptz
);
CREATE UNIQUE INDEX subscriptions_one_active ON subscriptions (provider_id) WHERE status = 'active';

CREATE TABLE payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id      integer NOT NULL REFERENCES providers(id),
  subscription_id  integer NOT NULL UNIQUE REFERENCES subscriptions(id),
  amount_paise     integer NOT NULL CHECK (amount_paise > 0),
  currency         text NOT NULL DEFAULT 'INR',
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  failure_reason   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  settled_at       timestamptz
);
-- Asking twice returns the same pending payment instead of creating another.
CREATE UNIQUE INDEX payments_one_pending ON payments (provider_id) WHERE status = 'pending';

-- One row per provider per quota period. A new month opens a new row, and so
-- does a successful payment. payment_id is UNIQUE, so one payment can never
-- reset a quota twice, whatever the application code does.
CREATE TABLE quota_cycles (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider_id  integer NOT NULL REFERENCES providers(id),
  month        date NOT NULL,
  cycle_no     integer NOT NULL DEFAULT 1,
  quota        integer NOT NULL,
  used         integer NOT NULL DEFAULT 0,
  payment_id   uuid UNIQUE REFERENCES payments(id),
  started_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, month, cycle_no),
  CONSTRAINT quota_never_exceeded CHECK (used BETWEEN 0 AND quota)
);

CREATE TABLE lead_assignments (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id         integer NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  provider_id     integer NOT NULL REFERENCES providers(id),
  quota_cycle_id  integer NOT NULL REFERENCES quota_cycles(id),
  slot            integer NOT NULL CHECK (slot BETWEEN 1 AND 3),
  role            text NOT NULL CHECK (role IN ('mandatory', 'rotation')),
  assigned_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT one_lead_per_provider UNIQUE (lead_id, provider_id),
  CONSTRAINT three_slots_per_lead UNIQUE (lead_id, slot)
);
CREATE INDEX lead_assignments_provider_idx ON lead_assignments (provider_id, assigned_at DESC, id DESC);
CREATE INDEX lead_assignments_cycle_idx ON lead_assignments (quota_cycle_id);

-- Outbox: written in the same transaction as the assignment, sent afterwards.
CREATE TABLE notifications (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id  integer NOT NULL UNIQUE REFERENCES lead_assignments(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts       integer NOT NULL DEFAULT 0,
  last_error     text,
  claimed_at     timestamptz,
  sent_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_unsent_idx ON notifications (id) WHERE status <> 'sent';

-- Every genuine gateway event, once. event_id is the idempotency key.
CREATE TABLE payment_events (
  event_id     text PRIMARY KEY,
  payment_id   uuid NOT NULL REFERENCES payments(id),
  type         text NOT NULL CHECK (type IN ('payment.succeeded', 'payment.failed')),
  outcome      text NOT NULL CHECK (outcome IN ('activated', 'marked_failed', 'ignored')),
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);

-- Every webhook call, including the rejected and repeated ones (audit log).
CREATE TABLE webhook_deliveries (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id     text,
  payment_id   text,
  result       text NOT NULL,
  detail       text,
  received_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_settings (
  id                      boolean PRIMARY KEY DEFAULT true CHECK (id),
  simulate_email_failure  boolean NOT NULL DEFAULT false
);

-- Checked at COMMIT: an assigned lead has exactly 3 assignments, a pending one
-- has none. A half-finished allocation cannot be committed.
CREATE FUNCTION check_lead_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target       integer;
  lead_status  text;
  assigned     integer;
BEGIN
  IF TG_TABLE_NAME = 'leads' THEN
    target := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target := OLD.lead_id;
  ELSE
    target := NEW.lead_id;
  END IF;

  SELECT status INTO lead_status FROM leads WHERE id = target;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT count(*) INTO assigned FROM lead_assignments WHERE lead_id = target;
  IF (lead_status = 'assigned' AND assigned <> 3) OR (lead_status = 'pending' AND assigned <> 0) THEN
    RAISE EXCEPTION 'Lead % is % but has % assignments', target, lead_status, assigned
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER leads_allocation_complete
  AFTER INSERT OR UPDATE ON leads
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_lead_allocation();
CREATE CONSTRAINT TRIGGER assignments_allocation_complete
  AFTER INSERT OR UPDATE OR DELETE ON lead_assignments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_lead_allocation();

-- Quota months follow Indian time, not the server's clock.
CREATE FUNCTION current_quota_month() RETURNS date LANGUAGE sql STABLE AS
  $$ SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date $$;

-- The cycle in force for each provider right now. A provider with no lead yet
-- this month has no row, so the full quota is shown.
CREATE VIEW provider_quota AS
SELECT p.id AS provider_id,
       coalesce(c.quota, p.monthly_quota)               AS quota,
       coalesce(c.used, 0)                              AS used,
       coalesce(c.quota, p.monthly_quota) - coalesce(c.used, 0) AS remaining
FROM providers p
LEFT JOIN LATERAL (
  SELECT quota, used FROM quota_cycles
  WHERE provider_id = p.id AND month = current_quota_month()
  ORDER BY cycle_no DESC LIMIT 1
) c ON true;
