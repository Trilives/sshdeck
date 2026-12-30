// Simulated IPC only: the real App and file-transfer components run in the browser.
export function installTauriFixture() {
  localStorage.setItem("sshdeck.file.right", "");
  const hosts = ["ready", "refused", "password", "slow"].map((id) => ({
    id,
    name: `Remote ${id}`,
    sshHost: "127.0.0.1",
    sshPort: "1",
    sshUser: "test",
    identityFile: "",
    extraOptions: "",
    proxyJump: "",
    forwards: [],
    pinned: false,
  }));
  const callbacks = new Map();
  const listeners = new Map();
  const sessions = new Map();
  const keys = new Set();
  let sequence = 0;
  let launchAtLogin = false;
  const cloud = { target: null, active: "默认配置", profiles: [{name:"默认配置",remote:null}], enabled: false, busy: false, error: "", lastSync: 0, head: 0 };
  const profiles = ["个人配置","公司配置"].map((name,i) => ({
    name, head: 3+i, modified: Date.now(), hosts: 4, encrypted: false,
  }));
  let settings = {
    theme: "light",
    accentColor: "blue",
    language: "zh-CN",
    logLevel: "info",
    closeBehavior: "ask",
    autoSortHosts: false,
    twoColumnHosts: true,
    autoUpdate: false,
    updateChannel: "preview",
    ...JSON.parse(sessionStorage.getItem("sshdeck.fixture.settings") ?? "{}"),
  };
  const fixture = (window.fixture = {
    hosts,
    cloud,
    logs: [],
    history: {},
    transferFolders: {},
    requests: [],
    closed: [],
    breakNextListing: false,
    pendingHostFingerprint: null,
    setupNeedsPassword: false,
    setupFailure: "",
    directAlreadyReady: false,
    uploaded: [],
    busyLocalPort: null,
    forward(name, bindPort, status) {
      return {
        id: name, name, mode: "local", status, keepConnected: false,
        bindHost: "127.0.0.1", bindPort, bindDisplay: `127.0.0.1:${bindPort}`,
        targetHost: "127.0.0.1", targetPort: "8000", targetDisplay: "127.0.0.1:8000",
      };
    },
    emit(event, payload) {
      for (const [id, listener] of listeners) {
        if (listener.event === event)
          callbacks.get(listener.handler)?.({ event, id, payload });
      }
    },
  });
  function updateForwards(hostId, update) {
    const index = hosts.findIndex((host) => host.id === hostId);
    const host = hosts[index];
    // Replace the host so dialogs must use the refreshed list, as with real IPC.
    hosts[index] = { ...host, forwards: update(host.forwards) };
    return hosts[index];
  }
  function listing(sessionId, path) {
    const remote = !!sessions.get(sessionId);
    const nested = path.endsWith("Projects");
    const entry = (name, isDir = false) => ({
      name,
      path: `${path.replace(/[\\/]+$/, "")}${remote ? "/" : "\\"}${name}`,
      isDir,
      isFile: !isDir,
      isLink: false,
      size: isDir ? 0 : 5,
      modified: 0,
    });
    const entries =
      path === "C:\\"
        ? [entry("Regression", true)]
        : path === "/"
          ? [entry("srv", true)]
          : path === "/srv"
            ? [entry(sessions.get(sessionId), true)]
            : path.endsWith(".config")
              ? [entry(".credentials"), entry("settings.json")]
              : nested
                ? [entry("README.md")]
                : [
                    entry("Projects", true),
                    entry(".config", true),
                    entry(".env"),
                    ...Array.from({ length: 250 }, (_, i) =>
                      entry(`file${i}.txt`),
                    ),
                  ];
    if (fixture.breakNextListing) {
      fixture.breakNextListing = false;
      entries[0].name = {}; // Invalid React child exercises the UI error boundary.
    }
    return { sessionId, path, roots: remote ? ["/"] : ["C:\\"], entries };
  }
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback(fn) {
      const id = ++sequence;
      callbacks.set(id, fn);
      return id;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    async invoke(command, args = {}) {
      fixture.requests.push({ command, ...args });
      switch (command) {
        case "cloud_status":
          return structuredClone({...cloud, target:cloud.target && {...cloud.target, name:cloud.profiles.find(p=>p.name===cloud.active)?.remote??""}});
        case "cloud_configure":
          if (cloud.enabled) throw "Locked";
          cloud.target = args.target;
          cloud.server = hosts.find(h => h.id === args.target.hostId);
          if(args.detach) cloud.profiles.forEach(p=>p.remote=null);
          return;
        case "profile_edit": {
          const {kind,name,new:next}=args.edit;
          const item=cloud.profiles.find(p=>p.name===name);
          if(kind==="create") cloud.profiles.push({name,remote:null});
          if(kind==="rename"){
            item.name=next;
            if(cloud.active===name)cloud.active=next;
          }
          if(kind==="unlink")item.remote=null;
          if(kind==="delete")cloud.profiles=cloud.profiles.filter(p=>p!==item);
          if(!cloud.profiles.some(p=>p.remote))cloud.enabled=false;
          return;
        }
        case "profile_link": {
          if(cloud.error)throw cloud.error;
          if(args.link.kind==="upload"){
            const name=args.link.remote.name;
            if(profiles.some(p=>p.name===name))throw "Name exists";
            profiles.push({name,head:1,hosts:4,encrypted:false});
            cloud.profiles.find(p=>p.name===cloud.active).remote=name;
          }else{
            for(const {name} of args.link.profiles)cloud.profiles.push({name,remote:name});
          }
          return;
        }
        case "cloud_disable":
          cloud.enabled = false;
          cloud.error = "";
          return;
        case "cloud_names":
          return profiles;
        case "cloud_switch":
          if (!cloud.profiles.some(p => p.name === args.name)) throw "Not cached";
          cloud.active = args.name;
          return;
        case "cloud_sync": {
          if (cloud.error) throw cloud.error;
          if (args.request.action === "activate") {
            cloud.enabled = true;
            cloud.head = 3;
            cloud.lastSync = Date.now();
          }
          if (!cloud.enabled && args.request.action !== "preview") throw "Disabled";
          const batch = cloud.profiles.filter(p=>p.remote).map(({remote:name})=>({
            name, head: profiles.find(p=>p.name===name).head, modified:Date.now(),hosts:4,forwards:0,device:"Office-PC",source:"current",
          }));
          return {
            batch, name: cloud.target.name,
            local: "example", head: 3, hosts: 4, forwards: 0, device: "Office-PC",
            modified: Date.now(), source: "remote",
            versions: [3, 2, 1].map(number => ({ number, uploaded: Date.now() - (3-number)*60000 })),
          };
        }
        case "list_hosts":
          return [...hosts];
        case "probe_connection":
          return args.hostId === "password" ? "password_required" : "ready";
        case "save_forward": {
          const f = args.forward;
          const saved = {
            ...f, status: f.status ?? "stopped",
            bindDisplay: `${f.bindHost}:${f.bindPort}`,
            targetDisplay: f.mode === "dynamic" ? "SOCKS proxy" : `${f.targetHost}:${f.targetPort}`,
          };
          return updateForwards(args.hostId, (rules) => [
            ...rules.filter((rule) => rule.id !== saved.id), saved,
          ]);
        }
        case "delete_forward":
          return updateForwards(args.hostId, (rules) => rules.filter((rule) => rule.id !== args.forwardId));
        case "change_forward_port":
          return updateForwards(args.hostId, (rules) => rules.map((rule) => {
            if (rule.id !== args.forwardId) return rule;
            const busy = rule.mode !== "remote" && args.port === fixture.busyLocalPort;
            const bindPort = String(busy ? args.port + 1 : args.port);
            const targetPort = String(args.port);
            return {
              ...rule, bindPort, bindDisplay: `${rule.bindHost}:${bindPort}`,
              ...(rule.mode !== "dynamic" && { targetPort, targetDisplay: `${rule.targetHost}:${targetPort}` }),
            };
          }));
        case "connect_forward":
        case "connect_forward_with_password":
        case "disconnect_forward":
        case "disconnect_host": {
          if (command === "connect_forward_with_password" && args.password !== "correct") {
            throw new Error("Forward authentication failed");
          }
          const status = command.startsWith("connect_") ? "running" : "stopped";
          return updateForwards(args.hostId, (rules) => rules.map((forward) =>
            command === "disconnect_host" || forward.id === args.forwardId
              ? { ...forward, status }
              : forward,
          ));
        }
        case "move_host": {
          const from = hosts.findIndex((host) => host.id === args.id);
          const to = hosts.findIndex((host) => host.id === args.targetId);
          const [host] = hosts.splice(from, 1);
          hosts.splice(to, 0, host);
          return;
        }
        case "get_settings":
          return settings;
        case "save_settings_cmd":
          settings = args.settings;
          sessionStorage.setItem("sshdeck.fixture.settings", JSON.stringify(settings));
          return settings;
        case "get_launch_at_login":
          return launchAtLogin;
        case "set_launch_at_login":
          launchAtLogin = args.enabled;
          return launchAtLogin;
        case "list_logs":
          return fixture.logs;
        case "list_history":
          return [...(fixture.history[args.hostId] ?? [])].sort((a, b) => b.openedAt - a.openedAt);
        case "list_transfer_folders":
          return fixture.transferFolders[args.hostId] ?? [];
        case "list_file_transfers":
          return [];
        case "check_ssh":
          return true;
        case "get_host_fingerprint": {
          const fingerprint = fixture.pendingHostFingerprint;
          if (!fingerprint || fingerprint.hostId !== args.hostId) return null;
          if (fingerprint.unavailable) throw "Fingerprint unavailable";
          return { endpoint: fingerprint.endpoint, fingerprint: fingerprint.fingerprint };
        }
        case "trust_host_fingerprint": {
          const fingerprint = fixture.pendingHostFingerprint;
          if (fingerprint?.hostId !== args.hostId || fingerprint.endpoint !== args.confirmed.endpoint ||
              fingerprint.fingerprint !== args.confirmed.fingerprint) throw "Fingerprint changed again";
          fixture.pendingHostFingerprint = null;
          return;
        }
        case "check_update": {
          const version = sessionStorage.getItem("sshdeck.fixture.offer." + args.channel) ?? sessionStorage.getItem("sshdeck.fixture.offer");
          if (fixture.holdUpdate) await new Promise(resolve => { fixture.releaseUpdate = resolve; });
          if (version === "offline") throw "Offline";
          return version ? {version, notes: "Release notes"} : null;
        }
        case "plugin:app|version":
          return sessionStorage.getItem("sshdeck.fixture.version") || "0.4.7-beta.3";
        case "plugin:event|listen": {
          const id = ++sequence;
          listeners.set(id, args);
          return id;
        }
        case "plugin:event|unlisten":
          listeners.delete(args.eventId);
          return;
        case "open_file_session": {
          await new Promise((resolve) =>
            setTimeout(resolve, args.hostId === "slow" ? 300 : 20),
          );
          if (args.hostId === "refused") throw "Connection refused";
          if (
            args.hostId === "password" &&
            !args.password &&
            !keys.has(args.hostId)
          )
            throw "Permission denied (publickey,password)";
          const id = `${args.hostId || "local"}-${++sequence}`;
          sessions.set(id, args.hostId || "");
          return listing(
            id,
            args.hostId ? `/srv/${args.hostId}` : "C:\\Regression",
          );
        }
        case "close_file_session":
          fixture.closed.push(args.sessionId);
          sessions.delete(args.sessionId);
          return;
        case "upload_public_key":
          await new Promise((resolve) => setTimeout(resolve, 100));
          if (args.hostId === "ready" || keys.has(args.hostId))
            return hosts.find((host) => host.id === args.hostId);
          if (args.password !== "correct")
            throw "Upload public key failed: Permission denied";
          keys.add(args.hostId);
          fixture.uploaded.push(args.hostId);
          return hosts.find((host) => host.id === args.hostId);
        case "setup_direct_access":
          await new Promise((resolve) => setTimeout(resolve, 100));
          if (fixture.setupFailure) throw fixture.setupFailure;
          if (fixture.directAlreadyReady)
            return { ready: true, passwordFor: null, alreadyReady: true };
          if (fixture.setupNeedsPassword && args.targetPassword !== "correct")
            return { ready: false, passwordFor: "target" };
          return { ready: true, passwordFor: null };
        case "vscode_open_path":
          return {
            addedToConfig: false,
            alias: "test",
            uri: "vscode-remote://test",
          };
        case "open_terminal": {
          if (!args.path) return;
          const entries = (fixture.history[args.hostId] ??= []);
          const current = entries.find((entry) => entry.label === args.path);
          if (current) {
            current.openedAt = Date.now();
          } else {
            entries.push({
              id: `terminal-${++sequence}`, hostId: args.hostId, kind: "terminal-path",
              label: args.path, uri: "", detail: "", openedAt: Date.now(),
            });
          }
          return;
        }
        case "vscode_status":
          if (fixture.holdVscode) await new Promise(resolve => { fixture.releaseVscode = resolve; });
          return { installed: true, remoteSsh: true };
        case "list_files":
          return listing(args.sessionId, args.path);
        default:
          return null;
      }
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
}
