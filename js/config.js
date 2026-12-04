// =========================================================
// Conexión con Supabase (base de datos del sistema)
// Estos dos datos son PÚBLICOS por diseño: la seguridad la dan
// las reglas de Row Level Security de supabase/schema.sql.
// Nunca pongas aquí la "service_role key" ni la contraseña de la base.
// =========================================================
window.APP_CONFIG = {
  SUPABASE_URL: 'https://uipvpoimnzlyaxqubmpy.supabase.co',      // p. ej. 'https://xxxxxxxx.supabase.co'
  SUPABASE_ANON_KEY: 'sb_publishable__WogrmpxyLn2r1RoIbBExg_44loUbUf',   // "anon public" / "publishable" key del proyecto
  WHATSAPP: '522215689753',
  ZONA: 'America/Mexico_City',
};
