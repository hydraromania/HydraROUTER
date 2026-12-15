import { getRequestTone, getUniqueProviders } from "./dashboardUtils";

const MAX_SCENE_KEYS = 5;
const MAX_SCENE_PROVIDERS = 7;

function distribute(nodes, start = 92, end = 468, center = 280) {
  if (nodes.length === 1) return [{ ...nodes[0], y: center }];
  const available = Math.min(end - start, Math.max(0, nodes.length - 1) * 82);
  const first = center - available / 2;
  return nodes.map((node, index) => ({
    ...node,
    y: nodes.length === 1 ? center : first + (available * index) / (nodes.length - 1),
  }));
}

function prioritize(nodes, selectedId, maximum) {
  if (!nodes.length) return nodes;
  const selected = nodes.find((node) => node.id === selectedId);
  const rest = nodes.filter((node) => node.id !== selectedId);
  return [...(selected ? [selected] : []), ...rest].slice(0, maximum);
}

export function buildSceneModel(snapshot, requests, providers, selectedRequestId) {
  const selectedRequest = requests.find((request) => request.id === selectedRequestId);
  const groups = snapshot?.keys || [];
  const sortedGroups = [...groups].sort((a, b) => (b.activeCount || 0) - (a.activeCount || 0) || (b.latestStartTime || 0) - (a.latestStartTime || 0));
  const keyNodes = prioritize(
    sortedGroups.map((group) => ({
      id: group.id,
      label: group.name || "Local client",
      sublabel: group.maskedKey || "Local / no key",
      active: group.activeCount || 0,
      type: "key",
    })),
    selectedRequest?.keyId,
    MAX_SCENE_KEYS
  );

  if (!keyNodes.length) {
    keyNodes.push({ id: "idle-client", label: "Waiting for clients", sublabel: "Send a request to /v1", active: 0, type: "key" });
  }

  const uniqueProviders = getUniqueProviders(providers, requests).map((provider) => {
    const providerRequests = requests.filter((request) => request.provider === provider.provider);
    return {
      id: provider.provider,
      provider: provider.provider,
      label: provider.name,
      sublabel: `${providerRequests.filter((request) => request.status === "active").length} active`,
      active: providerRequests.filter((request) => request.status === "active").length,
      error: providerRequests.some((request) => request.status === "error"),
      type: "provider",
    };
  });
  const providerNodes = prioritize(uniqueProviders, selectedRequest?.provider, MAX_SCENE_PROVIDERS);

  const positionedKeys = distribute(keyNodes).map((node) => ({ ...node, x: 130 }));
  const positionedProviders = distribute(providerNodes).map((node) => ({ ...node, x: 870 }));
  const keyMap = new Map(positionedKeys.map((node) => [node.id, node]));
  const providerMap = new Map(positionedProviders.map((node) => [node.id, node]));

  const paths = requests.slice(0, 24).map((request) => {
    const key = keyMap.get(request.keyId) || positionedKeys[0];
    const provider = providerMap.get(request.provider);
    if (!key || !provider) return null;
    const tone = getRequestTone(request);
    const incoming = `M ${key.x + 72} ${key.y} C 300 ${key.y}, 315 280, 466 280`;
    const outgoing = `M 534 280 C 685 280, 700 ${provider.y}, ${provider.x - 78} ${provider.y}`;
    return {
      id: request.id,
      request,
      key,
      provider,
      incoming,
      outgoing,
      color: tone.color,
      stage: tone.label,
      selected: request.id === selectedRequestId,
      active: request.status === "active",
    };
  }).filter(Boolean);

  return {
    keys: positionedKeys,
    providers: positionedProviders,
    router: { x: 500, y: 280, active: snapshot?.totals?.active || 0 },
    paths,
    hiddenProviders: Math.max(0, uniqueProviders.length - positionedProviders.length),
    hiddenKeys: Math.max(0, groups.length - Math.max(0, keyNodes.length - (groups.length ? 0 : 1))),
  };
}
