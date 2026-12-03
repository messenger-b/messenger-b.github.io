WITH principals AS MATERIALIZED (
  SELECT r.*,
         (r.rolname = current_user) AS is_current_user,
         (r.rolname = session_user) AS is_session_user,
         pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER') AS current_member,
         pg_catalog.pg_has_role(current_user, r.oid, 'USAGE') AS current_inherited,
         pg_catalog.pg_has_role(current_user, r.oid, 'SET') AS current_settable,
         pg_catalog.pg_has_role(session_user, r.oid, 'MEMBER') AS session_member,
         pg_catalog.pg_has_role(session_user, r.oid, 'USAGE') AS session_inherited,
         pg_catalog.pg_has_role(session_user, r.oid, 'SET') AS session_settable
  FROM pg_catalog.pg_roles r
  WHERE r.oid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
     OR r.oid = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = session_user)
     OR pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER')
     OR pg_catalog.pg_has_role(current_user, r.oid, 'USAGE')
     OR pg_catalog.pg_has_role(current_user, r.oid, 'SET')
     OR pg_catalog.pg_has_role(session_user, r.oid, 'MEMBER')
     OR pg_catalog.pg_has_role(session_user, r.oid, 'USAGE')
     OR pg_catalog.pg_has_role(session_user, r.oid, 'SET')
),
databases AS MATERIALIZED (
  SELECT oid, datname, datdba FROM pg_catalog.pg_database
),
user_relations AS MATERIALIZED (
  SELECT c.oid, c.relname, c.relkind, c.relowner, n.nspname
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p','f','v','m')
    AND n.nspname NOT IN ('pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
),
-- Read only owner columns from these catalogs. pg_subscription.subconninfo and
-- pg_user_mappings.umoptions can contain credentials and are never selected.
other_objects AS MATERIALIZED (
  SELECT c.collowner AS owner_oid FROM pg_catalog.pg_collation c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.collnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT c.conowner FROM pg_catalog.pg_conversion c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.connamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT o.oprowner FROM pg_catalog.pg_operator o
    JOIN pg_catalog.pg_namespace n ON n.oid=o.oprnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT t.cfgowner FROM pg_catalog.pg_ts_config t
    JOIN pg_catalog.pg_namespace n ON n.oid=t.cfgnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT t.dictowner FROM pg_catalog.pg_ts_dict t
    JOIN pg_catalog.pg_namespace n ON n.oid=t.dictnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT s.stxowner FROM pg_catalog.pg_statistic_ext s
    JOIN pg_catalog.pg_namespace n ON n.oid=s.stxnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT o.opcowner FROM pg_catalog.pg_opclass o
    JOIN pg_catalog.pg_namespace n ON n.oid=o.opcnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT o.opfowner FROM pg_catalog.pg_opfamily o
    JOIN pg_catalog.pg_namespace n ON n.oid=o.opfnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
  UNION ALL SELECT f.fdwowner FROM pg_catalog.pg_foreign_data_wrapper f
  UNION ALL SELECT s.srvowner FROM pg_catalog.pg_foreign_server s
  UNION ALL SELECT l.lanowner FROM pg_catalog.pg_language l
  UNION ALL SELECT e.extowner FROM pg_catalog.pg_extension e
  UNION ALL SELECT e.evtowner FROM pg_catalog.pg_event_trigger e
  UNION ALL SELECT p.pubowner FROM pg_catalog.pg_publication p
  UNION ALL SELECT s.subowner FROM pg_catalog.pg_subscription s
  UNION ALL SELECT u.umuser FROM pg_catalog.pg_user_mappings u WHERE u.umuser <> 0
  UNION ALL SELECT t.spcowner FROM pg_catalog.pg_tablespace t
)
SELECT jsonb_build_object(
  'inventory_version', 3,
  'principals', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'role_name', r.rolname,
      'is_current_user', r.is_current_user,
      'is_session_user', r.is_session_user,
      'membership_modes', jsonb_build_object(
        'current_user', jsonb_build_object(
          'member', r.current_member,
          'inherited', r.current_inherited,
          'settable', r.current_settable
        ),
        'session_user', jsonb_build_object(
          'member', r.session_member,
          'inherited', r.session_inherited,
          'settable', r.session_settable
        )
      ),
      'role_flags', jsonb_build_object(
        'rolsuper', r.rolsuper, 'rolbypassrls', r.rolbypassrls,
        'rolcreatedb', r.rolcreatedb, 'rolcreaterole', r.rolcreaterole,
        'rolreplication', r.rolreplication
      ),
      'dangerous_role_membership', (
        r.rolname IN (
          'postgres','supabase_admin','service_role','pg_read_all_data',
          'pg_write_all_data','pg_read_server_files','pg_write_server_files',
          'pg_execute_server_program','pg_monitor','pg_read_all_settings','pg_read_all_stats',
          'pg_maintain','pg_checkpoint','pg_signal_backend','pg_create_subscription',
          'pg_use_reserved_connections','pg_stat_scan_tables','pg_database_owner'
        )
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_roles dangerous
          WHERE dangerous.rolname IN (
            'postgres','supabase_admin','service_role','pg_read_all_data',
            'pg_write_all_data','pg_read_server_files','pg_write_server_files',
            'pg_execute_server_program','pg_monitor','pg_read_all_settings','pg_read_all_stats',
            'pg_maintain','pg_checkpoint','pg_signal_backend','pg_create_subscription',
            'pg_use_reserved_connections','pg_stat_scan_tables','pg_database_owner'
          )
          AND pg_catalog.pg_has_role(r.oid, dangerous.oid, 'MEMBER')
        )
      ),
      'database_create', EXISTS (SELECT 1 FROM databases d WHERE pg_catalog.has_database_privilege(r.oid,d.oid,'CREATE')),
      'database_owner', EXISTS (SELECT 1 FROM databases d WHERE d.datdba=r.oid),
      'database_temp', EXISTS (SELECT 1 FROM databases d WHERE pg_catalog.has_database_privilege(r.oid,d.oid,'TEMP')),
      'schema_create', EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n
        WHERE n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')
      ),
      'schema_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n
        WHERE n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND n.nspowner=r.oid
      ),
      'table_write', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind IN ('r','p','v','m','f')
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND (
            pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT')
            OR pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE')
            OR pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE')
            OR pg_catalog.has_table_privilege(r.oid, c.oid, 'TRUNCATE')
            OR pg_catalog.has_table_privilege(r.oid, c.oid, 'REFERENCES')
            OR pg_catalog.has_table_privilege(r.oid, c.oid, 'TRIGGER')
          )
      ),
      'table_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind IN ('r','p','v','m','f')
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND c.relowner=r.oid
      ),
      'unexpected_table_select', EXISTS (
        SELECT 1 FROM user_relations c
        WHERE NOT (c.nspname='supabase_migrations' AND c.relname='schema_migrations')
          AND pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT')
      ),
      'column_select', EXISTS (
        SELECT 1 FROM user_relations c
        WHERE NOT (c.nspname='supabase_migrations' AND c.relname='schema_migrations')
          AND pg_catalog.has_any_column_privilege(r.oid, c.oid, 'SELECT')
      ),
      'column_insert', EXISTS (
        SELECT 1 FROM user_relations c
        WHERE pg_catalog.has_any_column_privilege(r.oid, c.oid, 'INSERT')
      ),
      'column_update', EXISTS (
        SELECT 1 FROM user_relations c
        WHERE pg_catalog.has_any_column_privilege(r.oid, c.oid, 'UPDATE')
      ),
      'column_references', EXISTS (
        SELECT 1 FROM user_relations c
        WHERE pg_catalog.has_any_column_privilege(r.oid, c.oid, 'REFERENCES')
      ),
      'sequence_read', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND CASE WHEN c.relkind='S'
            THEN pg_catalog.has_sequence_privilege(r.oid, c.oid, 'SELECT')
            ELSE false
          END
      ),
      'sequence_write', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='S'
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND CASE WHEN c.relkind='S' THEN (
            pg_catalog.has_sequence_privilege(r.oid, c.oid, 'USAGE')
            OR pg_catalog.has_sequence_privilege(r.oid, c.oid, 'UPDATE')
          ) ELSE false END
      ),
      'sequence_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='S'
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND c.relowner=r.oid
      ),
      'maintain', EXISTS (
        SELECT 1 FROM user_relations c
        WHERE pg_catalog.has_table_privilege(r.oid, c.oid, 'MAINTAIN')
      ),
      'pg_maintain_membership', EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles m
        WHERE m.rolname='pg_maintain' AND pg_catalog.pg_has_role(r.oid,m.oid,'MEMBER')
      ),
      'security_definer_execute', EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE p.prosecdef AND p.prokind IN ('f','p','a','w')
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE')
      ),
      'security_definer_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE p.prosecdef AND p.prokind IN ('f','p','a','w')
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND p.proowner=r.oid
      ),
      'routine_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE p.prokind IN ('f','p','a','w')
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND p.proowner=r.oid
      ),
      'type_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_type t
        JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
        WHERE t.typtype IN ('b','d','e','r','m','c')
          AND t.typrelid=0 AND t.typelem=0
          AND n.nspname NOT IN ('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
          AND t.typowner=r.oid
      ),
      'other_object_owner', EXISTS (
        SELECT 1 FROM other_objects o WHERE o.owner_oid=r.oid
      ),
      'large_object_read', EXISTS (
        SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
        WHERE a.grantee=r.oid AND a.privilege_type='SELECT'
      ),
      'large_object_write', EXISTS (
        SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
        WHERE a.grantee=r.oid AND a.privilege_type='UPDATE'
      ),
      'large_object_owner', EXISTS (
        SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom WHERE lom.lomowner=r.oid
      ),
      'parameter_set', EXISTS (
        SELECT 1 FROM pg_catalog.pg_parameter_acl p
        WHERE pg_catalog.has_parameter_privilege(r.oid,p.parname,'SET')
      ),
      'parameter_alter_system', EXISTS (
        SELECT 1 FROM pg_catalog.pg_parameter_acl p
        WHERE pg_catalog.has_parameter_privilege(r.oid,p.parname,'ALTER SYSTEM')
      ),
      'admin_option_membership', EXISTS (
        SELECT 1 FROM pg_catalog.pg_auth_members m
        WHERE m.member=r.oid AND m.admin_option
      )
    ) ORDER BY r.rolname)
    FROM principals r
  ), '[]'::jsonb),
  'public', jsonb_build_object(
    'database_create', EXISTS (SELECT 1 FROM databases d WHERE pg_catalog.has_database_privilege('public',d.oid,'CREATE')),
    'database_temp', EXISTS (SELECT 1 FROM databases d WHERE pg_catalog.has_database_privilege('public',d.oid,'TEMP')),
    'schema_create', EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace n
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND pg_catalog.has_schema_privilege('public',n.oid,'CREATE')
    ),
    'table_select', EXISTS (
      SELECT 1 FROM user_relations c
      WHERE pg_catalog.has_table_privilege('public',c.oid,'SELECT')
    ),
    'table_write', EXISTS (
      SELECT 1 FROM user_relations c
      WHERE pg_catalog.has_table_privilege('public',c.oid,'INSERT')
         OR pg_catalog.has_table_privilege('public',c.oid,'UPDATE')
         OR pg_catalog.has_table_privilege('public',c.oid,'DELETE')
         OR pg_catalog.has_table_privilege('public',c.oid,'TRUNCATE')
         OR pg_catalog.has_table_privilege('public',c.oid,'REFERENCES')
         OR pg_catalog.has_table_privilege('public',c.oid,'TRIGGER')
    ),
    'column_select', EXISTS (SELECT 1 FROM user_relations c WHERE pg_catalog.has_any_column_privilege('public',c.oid,'SELECT')),
    'column_insert', EXISTS (SELECT 1 FROM user_relations c WHERE pg_catalog.has_any_column_privilege('public',c.oid,'INSERT')),
    'column_update', EXISTS (SELECT 1 FROM user_relations c WHERE pg_catalog.has_any_column_privilege('public',c.oid,'UPDATE')),
    'column_references', EXISTS (SELECT 1 FROM user_relations c WHERE pg_catalog.has_any_column_privilege('public',c.oid,'REFERENCES')),
    'sequence_read', EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
        AND CASE WHEN c.relkind='S'
          THEN pg_catalog.has_sequence_privilege('public',c.oid,'SELECT')
          ELSE false
        END
    ),
    'sequence_write', EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
        AND CASE WHEN c.relkind='S' THEN (
          pg_catalog.has_sequence_privilege('public',c.oid,'USAGE')
          OR pg_catalog.has_sequence_privilege('public',c.oid,'UPDATE')
        ) ELSE false END
    ),
    'maintain', EXISTS (SELECT 1 FROM user_relations c WHERE pg_catalog.has_table_privilege('public',c.oid,'MAINTAIN')),
    'security_definer_execute', EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE p.prosecdef AND p.prokind IN ('f','p','a','w')
        AND n.nspname NOT IN ('pg_catalog','information_schema')
        AND pg_catalog.has_function_privilege('public',p.oid,'EXECUTE')
    ),
    'parameter_set', EXISTS (SELECT 1 FROM pg_catalog.pg_parameter_acl p WHERE pg_catalog.has_parameter_privilege('public',p.parname,'SET')),
    'parameter_alter_system', EXISTS (SELECT 1 FROM pg_catalog.pg_parameter_acl p WHERE pg_catalog.has_parameter_privilege('public',p.parname,'ALTER SYSTEM')),
    'large_object_read', EXISTS (
      SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
      WHERE a.grantee=0 AND a.privilege_type='SELECT'
    ),
    'large_object_write', EXISTS (
      SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
      WHERE a.grantee=0 AND a.privilege_type='UPDATE'
    )
  ),
  'database_inventory', jsonb_build_object(
    'catalog_present', pg_catalog.to_regclass('pg_catalog.pg_database') IS NOT NULL,
    'database_count', (SELECT count(*) FROM databases),
    'principal_owner', EXISTS (SELECT 1 FROM databases d WHERE d.datdba IN (SELECT oid FROM principals)),
    'principal_create', EXISTS (SELECT 1 FROM principals r CROSS JOIN databases d WHERE pg_catalog.has_database_privilege(r.oid,d.oid,'CREATE')),
    'principal_temp', EXISTS (SELECT 1 FROM principals r CROSS JOIN databases d WHERE pg_catalog.has_database_privilege(r.oid,d.oid,'TEMP')),
    'public_create', EXISTS (SELECT 1 FROM databases d WHERE pg_catalog.has_database_privilege('public',d.oid,'CREATE')),
    'public_temp', EXISTS (SELECT 1 FROM databases d WHERE pg_catalog.has_database_privilege('public',d.oid,'TEMP'))
  ),
  'migration_ledger', jsonb_build_object(
    'present', EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='supabase_migrations' AND c.relname='schema_migrations' AND c.relkind IN ('r','p')
    ),
    'schema_usage', EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace n
      WHERE n.nspname='supabase_migrations' AND pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE')
    ),
    'select', COALESCE((
      SELECT pg_catalog.has_table_privilege(current_user,c.oid,'SELECT')
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='supabase_migrations' AND c.relname='schema_migrations' AND c.relkind IN ('r','p')
    ), false),
    'column_select', COALESCE((
      SELECT pg_catalog.has_any_column_privilege(current_user,c.oid,'SELECT')
      FROM user_relations c
      WHERE c.nspname='supabase_migrations' AND c.relname='schema_migrations'
    ), false),
    'write', EXISTS (
      SELECT 1 FROM user_relations c
      WHERE c.nspname='supabase_migrations' AND c.relname='schema_migrations'
        AND EXISTS (
          SELECT 1 FROM principals r
          WHERE pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT')
             OR pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE')
             OR pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE')
             OR pg_catalog.has_table_privilege(r.oid, c.oid, 'TRUNCATE')
             OR pg_catalog.has_table_privilege(r.oid, c.oid, 'REFERENCES')
             OR pg_catalog.has_table_privilege(r.oid, c.oid, 'TRIGGER')
        )
    ),
    'column_write', EXISTS (
      SELECT 1 FROM user_relations c
      WHERE c.nspname='supabase_migrations' AND c.relname='schema_migrations'
        AND EXISTS (
          SELECT 1 FROM principals r
          WHERE pg_catalog.has_any_column_privilege(r.oid, c.oid, 'INSERT')
             OR pg_catalog.has_any_column_privilege(r.oid, c.oid, 'UPDATE')
             OR pg_catalog.has_any_column_privilege(r.oid, c.oid, 'REFERENCES')
        )
    )
  ),
  'public_schema_usage', EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace n
    WHERE n.nspname='public' AND pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE')
  ),
  'parameter_acl', jsonb_build_object(
    'catalog_present', pg_catalog.to_regclass('pg_catalog.pg_parameter_acl') IS NOT NULL,
    'effective_set', EXISTS (SELECT 1 FROM pg_catalog.pg_parameter_acl p WHERE pg_catalog.has_parameter_privilege(current_user,p.parname,'SET')),
    'effective_alter_system', EXISTS (SELECT 1 FROM pg_catalog.pg_parameter_acl p WHERE pg_catalog.has_parameter_privilege(current_user,p.parname,'ALTER SYSTEM')),
    'public_set', EXISTS (SELECT 1 FROM pg_catalog.pg_parameter_acl p WHERE pg_catalog.has_parameter_privilege('public',p.parname,'SET')),
    'public_alter_system', EXISTS (SELECT 1 FROM pg_catalog.pg_parameter_acl p WHERE pg_catalog.has_parameter_privilege('public',p.parname,'ALTER SYSTEM')),
    'entry_count', (SELECT count(*) FROM pg_catalog.pg_parameter_acl)
  ),
  'large_objects', jsonb_build_object(
    'catalog_present', pg_catalog.to_regclass('pg_catalog.pg_largeobject_metadata') IS NOT NULL,
    'object_count', (SELECT count(*) FROM pg_catalog.pg_largeobject_metadata),
    'public_read', EXISTS (
      SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
      WHERE a.grantee=0 AND a.privilege_type='SELECT'
    ),
    'public_write', EXISTS (
      SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
      WHERE a.grantee=0 AND a.privilege_type='UPDATE'
    ),
    'principal_read', EXISTS (
      SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
      WHERE a.grantee IN (SELECT oid FROM principals) AND a.privilege_type='SELECT'
    ),
    'principal_write', EXISTS (
      SELECT 1 FROM pg_catalog.pg_largeobject_metadata lom
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(lom.lomacl,pg_catalog.acldefault('L',lom.lomowner))) a
      WHERE a.grantee IN (SELECT oid FROM principals) AND a.privilege_type='UPDATE'
    ),
    'scope', 'acl_inventory_included'
  ),
  'default_acl', jsonb_build_object(
    'catalog_present', pg_catalog.to_regclass('pg_catalog.pg_default_acl') IS NOT NULL,
    'scope', 'future_objects_only',
    'affects_current_objects', false,
    'current_acl_checked_separately', true,
    'effective_role_entry_count', (
      SELECT count(*) FROM pg_catalog.pg_default_acl d
      WHERE d.defaclrole IN (SELECT oid FROM principals)
         OR EXISTS (
           SELECT 1 FROM pg_catalog.aclexplode(COALESCE(d.defaclacl,'{}'::pg_catalog.aclitem[])) a
           WHERE a.grantee IN (SELECT oid FROM principals)
         )
    ),
    'public_entry_count', (
      SELECT count(*) FROM pg_catalog.pg_default_acl d
      WHERE EXISTS (
        SELECT 1 FROM pg_catalog.aclexplode(COALESCE(d.defaclacl,'{}'::pg_catalog.aclitem[])) a
        WHERE a.grantee=0
      )
    )
  )
);
