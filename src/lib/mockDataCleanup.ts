const CLEANUP_MARKER = 'hwb_mock_data_cleanup_v1';

export async function clearMockDataOnce(): Promise<void> {
  if (localStorage.getItem(CLEANUP_MARKER) === 'true') return;
  // The old first-visit cleanup deleted real staff and inventory from localStorage and
  // Supabase. Defaults are no longer seeded into these stores, so startup must preserve data.
  localStorage.setItem(CLEANUP_MARKER, 'true');
}
