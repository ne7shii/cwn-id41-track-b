-- 002_seed.sql · บัญชีทดสอบ 4 บัญชีตาม DESIGN §7.2 · รหัสผ่านทุกบัญชี Hw-test-pass (bcrypt cost 10)
INSERT INTO users (username, password_hash, role, unit) VALUES
  ('staff1',    '$2a$10$K8vpACXZ2FuJDmIB1X/gg.sVKRK8/rlIULtKZCaoHdINv0sVcJvDO', 'staff',    'U1'),
  ('staff2',    '$2a$10$nxsLYlu.AIe39PKe1AEcjObJf6PFXqxoDAIxi5E7IpzsncQSZ/SBu', 'staff',    'U2'),
  ('reviewer1', '$2a$10$NpMUl6Zlvv0/vdkOvRs2H.idl08OlCGequyeS.fkmZ/u2u.t/kiO6', 'reviewer', NULL),
  ('admin1',    '$2a$10$CZjZaIxHKel6RyWqB7ZzAeO/DdavGXaMAWReziMEvfVTWZ7rF1iku', 'admin',    NULL)
ON CONFLICT (username) DO UPDATE
  SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role, unit = EXCLUDED.unit;

INSERT INTO dispatcher_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
