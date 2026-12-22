INSERT INTO services (id, name) VALUES (1, 'Service 1'), (2, 'Service 2'), (3, 'Service 3');

INSERT INTO providers (id, name, email)
SELECT n, 'Provider ' || n, 'provider' || n || '@example.com' FROM generate_series(1, 8) n;

INSERT INTO provider_services (provider_id, service_id) VALUES
  (1,1),(2,1),(3,1),(4,1),
  (5,2),(6,2),(7,2),(8,2),
  (1,3),(2,3),(3,3),(4,3),(5,3),(6,3),(7,3),(8,3);

INSERT INTO allocation_rules (service_id, provider_id, role, position) VALUES
  (1, 1, 'mandatory', 1),
  (1, 2, 'rotation', 1), (1, 3, 'rotation', 2), (1, 4, 'rotation', 3),
  (2, 5, 'mandatory', 1),
  (2, 6, 'rotation', 1), (2, 7, 'rotation', 2), (2, 8, 'rotation', 3),
  (3, 1, 'mandatory', 1), (3, 4, 'mandatory', 2),
  (3, 2, 'rotation', 1), (3, 3, 'rotation', 2), (3, 5, 'rotation', 3),
  (3, 6, 'rotation', 4), (3, 7, 'rotation', 5), (3, 8, 'rotation', 6);

INSERT INTO rotation_state (service_id) VALUES (1), (2), (3);
INSERT INTO app_settings DEFAULT VALUES;
