// Supabase Configuration
const SUPABASE_URL = 'https://pseyowecodortdepdcgu.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBzZXlvd2Vjb2RvcnRkZXBkY2d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ1NTU4OTEsImV4cCI6MjEwMDEzMTg5MX0.vs4butCHtdH2-TVveUCBeI1GoXYdPlmYyeQkua4NZqk';

function initSupabase() {
  if (typeof supabase !== 'undefined' && supabase.createClient) {
    window.supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
}

initSupabase();
window.addEventListener('DOMContentLoaded', initSupabase);

window.SUPABASE_URL = SUPABASE_URL;
window.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;
