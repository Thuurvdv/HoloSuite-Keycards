export const classificationIcons = {
  "fa-key": "IconKey",
  "fa-shield-halved": "IconShield",
  "fa-wrench": "IconWrench",
  "fa-kit-medical": "IconMedical",
  "fa-building": "IconBuilding",
  "fa-skull": "IconSkull",
  "fa-id-badge": "IconBadge",
  "fa-flask": "IconScience",
  "fa-lock": "IconLock"
};

const defaults = {
  security: { accent: "#d8a344", icon: "fa-shield-halved" },
  engineering: { accent: "#e38a54", icon: "fa-wrench" },
  medical: { accent: "#63b991", icon: "fa-kit-medical" },
  administration: { accent: "#6b9fe3", icon: "fa-building" },
  general: { accent: "#9fa8b6", icon: "fa-key" }
};

export function classificationStyle(id, values = {}) {
  const fallback = Object.hasOwn(defaults, id) ? defaults[id] : defaults.general;
  return {
    accent: typeof values.accent === "string" && /^#[\da-f]{6}$/i.test(values.accent) ? values.accent : fallback.accent,
    icon: Object.hasOwn(classificationIcons, values.icon) ? values.icon : fallback.icon
  };
}
