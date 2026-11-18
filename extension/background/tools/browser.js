export function browserTools({ api }) {
  return {
    browser_info: {
      tabScoped: false,
      async run() {
        const info = await api.runtime.getBrowserInfo();
        const windows = await api.windows.getAll({ windowTypes: ["normal"] });
        const browserId = new URL(api.runtime.getURL("")).host;
        return JSON.stringify({ browserId, name: info.name, version: info.version, windows: windows.length });
      },
    },
  };
}
