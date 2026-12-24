DELETE rp FROM role_permissions rp
JOIN permissions p ON p.id = rp.permission_id
WHERE rp.role_id = 2 AND p.code = 'imports.manage';
