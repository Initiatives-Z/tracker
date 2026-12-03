// =====================================================================
//  config.js · the only file you edit after setup
//  Both values come from Supabase → Project Settings → API Keys.
// =====================================================================
export const APP_NAME = "Tracker";
export const ORG_LABEL = "Initiatives-Z";

// "Project URL" — no trailing slash
export const SUPABASE_URL = "https://qqqhtuersnjyehuvazjx.supabase.co/rest/v1/";

// The "anon public" key. Safe to publish: on its own it can read nothing,
// because every table is protected by row level security.
export const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFxcWh0dWVyc25qeWVodXZhemp4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNjcyNzksImV4cCI6MjExMTg0MzI3OX0.H8ptIQVMQwqiu7uCp-bsrvyBFz5rv_Ngjuki58NYh5s";

export const WORKDAY_HOURS = 8;
export const KICKOFF_IST = "09:00";
