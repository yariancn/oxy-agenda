-- Dueño siempre activo en Guadalajara: diagnóstico + reparación.
-- Correr en el SQL Editor del Supabase de GUADALAJARA (proyecto yspysvrktdbyvduewlro).

-- 1) Diagnóstico: ¿existe el usuario en esta base, está activo y con qué PIN?
SELECT id, name, email, role, is_active, pin, length(pin) AS pin_len
FROM users_staff
WHERE lower(trim(email)) = 'yarianc@yahoo.com'
   OR name ILIKE '%yarian%';

-- 2) Si SÍ existe pero está inactivo / PIN distinto / correo con mayúsculas o espacios:
UPDATE users_staff
SET is_active = true,
    pin = '131975',
    email = 'yarianc@yahoo.com'
WHERE lower(trim(email)) = 'yarianc@yahoo.com';

-- 3) Si NO existe (el usuario estaba solo en la base de Houston): crearlo con el rol de nivel más alto.
INSERT INTO users_staff (name, role, cert, is_active, pin, email, notify_on_booking)
SELECT 'Yarian', r.name, '', true, '131975', 'yarianc@yahoo.com', true
FROM user_roles r
ORDER BY r.level ASC
LIMIT 1
-- Solo si el paso 1 no devolvió nada:
;
