export interface NoteWidgetPlugin {
  /**
   * The cloud workspace the app has open, which home-screen note widgets
   * read from. Both null for a local workspace: a widget can only show a
   * note the server has.
   */
  setWorkspace(options: {
    server: string | null;
    workspaceId: string | null;
  }): Promise<{ ok: boolean }>;
  /**
   * The place the journal's weather is shown for, which the journal widget
   * shows a weather line for too. Both null when the weather is off.
   */
  setWeather(options: {
    latitude: number | null;
    longitude: number | null;
    fahrenheit: boolean;
  }): Promise<{ ok: boolean }>;
}
