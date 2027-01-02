// \0rolldown/runtime.js
var e = (e, t) => () => (t || (e((t = { exports: {} }).exports, t, t.exports), e = null), t.exports);
// jsx-runtime.js
function o(e, t, ...n) {
	if (typeof e == "function") return e({
		...t,
		children: n
	});
	let r = typeof e == "string" && (/* @__PURE__ */ new Set([
		"svg",
		"g",
		"circle",
		"ellipse",
		"line",
		"path",
		"polygon",
		"polyline",
		"rect",
		"text",
		"tspan",
		"defs",
		"filter",
		"feGaussianBlur",
		"feOffset",
		"feMerge",
		"feMergeNode",
		"clipPath",
		"mask",
		"use",
		"pattern",
		"linearGradient",
		"radialGradient",
		"stop",
		"foreignObject"
	])).has(e.toLowerCase()), i = r ? document.createElementNS("http://www.w3.org/2000/svg", e) : document.createElement(e);
	for (let e in t) if (t[e] != null) {
		if (e === "className") i.setAttribute("class", t[e]);
		else if (e === "htmlFor") i.setAttribute("for", t[e]);
		else if (e.startsWith("on") && typeof t[e] == "function") {
			let n = e.substring(2).toLowerCase();
			i.addEventListener(n, t[e]);
		} else if (e === "style" && typeof t[e] == "object") Object.assign(i.style, t[e]);
		else if (e === "ref" && typeof t[e] == "function") t[e](i);
		else if (r) i.setAttribute(e, t[e]);
		else if (e in i && typeof i[e] != "function") try {
			i[e] = t[e];
		} catch {
			i.setAttribute(e, t[e]);
		}
		else i.setAttribute(e, t[e]);
	}
	return n.forEach((e) => {
		e != null && e !== !1 && (Array.isArray(e) ? e.forEach((e) => {
			e != null && e !== !1 && i.append(e instanceof Node ? e : String(e));
		}) : i.append(e instanceof Node ? e : String(e)));
	}), i;
}
// lib/core/createWebComponent.ts
var s = (e) => e.replace(/([A-Z])/g, "-$1").toLowerCase(), oe = (e) => e.replace(/-([a-z])/g, (e, t) => t.toUpperCase()), i = [
	"id",
	"name",
	"ariaLabel",
	"title",
	"label",
	"content",
	"value",
	"defaultValue",
	"defaultChecked",
	"maxLength",
	"readOnly",
	"required",
	"className",
	"helperText",
	"errorMessage",
	"successMessage",
	"count"
];
function a(e) {
	if (typeof HTMLElement > "u") throw Error("Asharyu custom elements must be created in a browser.");
	let t = e.defaultProps || {}, n = /* @__PURE__ */ new Map();
	for (let e of [...Object.keys(t), ...i]) n.set(s(e), e), n.set(e.toLowerCase(), e);
	n.set("aria-label", "ariaLabel");
	for (let t of e.observedAttributes || []) n.set(t, n.get(t) || oe(t));
	return class extends HTMLElement {
		_props = { ...t };
		_state = {};
		_cleanup;
		_isMounted = !1;
		_root;
		_capturedChildren;
		_composing = !1;
		_pendingRender = !1;
		constructor() {
			super(), this._root = e.mode === "shadow" ? this.attachShadow({ mode: "open" }) : this, this.addEventListener("compositionstart", () => {
				this._composing = !0;
			}), this.addEventListener("compositionend", () => {
				this._composing = !1, this._pendingRender && (this._pendingRender = !1, queueMicrotask(() => this._isMounted && this._rerender()));
			});
		}
		static get observedAttributes() {
			return [...n.keys()];
		}
		_createContext() {
			let e = this;
			return {
				element: this,
				get props() {
					return e._props;
				},
				get state() {
					return e._state;
				},
				setState: (e, t) => {
					let n = typeof e == "function" ? e(this._state) : e;
					this._state = {
						...this._state,
						...n
					}, t?.render !== !1 && this._rerender();
				},
				emit: (e, t) => {
					this.dispatchEvent(new CustomEvent(e, {
						detail: t,
						bubbles: !0,
						composed: !0
					}));
				}
			};
		}
		connectedCallback() {
			this._capturedChildren ||= Array.from(this.childNodes);
			let t = e.initialState || e.getInitialState;
			this._state = t ? t(this._props) : {}, this._isMounted = !0, this._rerender();
			let n = e.lifecycle?.onMount?.(this._createContext());
			typeof n == "function" && (this._cleanup = n);
		}
		disconnectedCallback() {
			this._cleanup?.(), this._cleanup = void 0, e.lifecycle?.onDestroy?.(this._createContext()), this._isMounted = !1, this._composing = !1, this._pendingRender = !1;
		}
		attributeChangedCallback(r, i, a) {
			if (i === a) return;
			let o = n.get(r) || r, s;
			if (a === null) s = t[o];
			else if (e.parseAttribute && e.observedAttributes?.includes(r)) s = e.parseAttribute(r, a);
			else if (typeof t[o] == "boolean" || /^(checked|defaultChecked|required|readOnly|disabled)$/.test(o)) s = a !== "false";
			else if (typeof t[o] == "number" || /^(rows|cols|maxLength)$/.test(o)) {
				let e = Number(a);
				s = Number.isFinite(e) ? e : t[o];
			} else s = a;
			this.setProps({ [o]: s });
		}
		_rerender() {
			if (this._composing) {
				this._pendingRender = !0;
				return;
			}
			let t = this._root instanceof ShadowRoot ? this._root.activeElement : document.activeElement, n = "input, textarea, select, button, [tabindex]", r = Array.from(this._root.querySelectorAll(n)), i = t instanceof HTMLElement ? r.indexOf(t) : -1, a = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement ? t : null, o = a ? [a.selectionStart, a.selectionEnd] : null, s = this._createContext(), c = e.render({
				...this._props,
				children: this._props.children ?? this._capturedChildren
			}, this._state, s);
			if (!(this._root === this && c instanceof Node && this.firstChild === c && this.lastChild === c)) {
				if (c instanceof Node ? this._root.replaceChildren(c) : typeof c == "string" ? this._root.replaceChildren(document.createTextNode(c)) : this._root.replaceChildren(), this._root instanceof ShadowRoot && e.style) {
					let t = document.createElement("style");
					t.textContent = e.style, this._root.prepend(t);
				}
				if (i >= 0) {
					let e = this._root.querySelectorAll(n)[i];
					if (e && e.tagName === t?.tagName && (e.focus({ preventScroll: !0 }), o && o[0] !== null && o[1] !== null && (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement))) try {
						e.setSelectionRange(o[0], o[1]);
					} catch {}
				}
			}
		}
		setProps(t) {
			let n = this._props;
			this._props = {
				...this._props,
				...t
			}, this._isMounted && (e.lifecycle?.onUpdate?.(n, this._props, this._createContext()), this._rerender());
		}
	};
}
function t(e) {
	if (typeof HTMLElement > "u" || typeof customElements > "u") return;
	let t = customElements.get(e.name);
	if (t) return t;
	let n = a(e);
	return customElements.define(e.name, n), n;
}
// lib/core/createReactComponent.ts
function n(e, t) {
	let { useState: n, useEffect: r, useRef: i, createElement: a } = e;
	return function(e) {
		let o = {
			...t.defaultProps || {},
			...e
		}, [s, c] = n(() => t.initialState ? t.initialState(o) : {}), l = i(null), u = i(o), d = {
			element: l.current,
			props: o,
			state: s,
			setState: (e) => {
				c((t) => {
					let n = typeof e == "function" ? e(t) : e;
					return {
						...t,
						...n
					};
				});
			},
			emit: (t, n) => {
				let r = t.replace(/-([a-z])/g, (e, t) => t.toUpperCase()), i = `on${r.charAt(0).toUpperCase()}${r.slice(1)}`;
				typeof e[i] == "function" && e[i](n), l.current && typeof l.current.dispatchEvent == "function" && l.current.dispatchEvent(new CustomEvent(t, {
					detail: n,
					bubbles: !0,
					composed: !0
				}));
			}
		};
		return r(() => {
			d.element = l.current;
			let e;
			return t.lifecycle?.onMount && (e = t.lifecycle.onMount(d)), () => {
				typeof e == "function" && e(), t.lifecycle?.onDestroy && t.lifecycle.onDestroy(d);
			};
		}, []), r(() => {
			u.current && u.current !== o && t.lifecycle?.onUpdate && t.lifecycle.onUpdate(u.current, o, d), u.current = o;
		}, [o]), a(t.name, {
			ref: l,
			...o
		}, e.children);
	};
}
// lib/core/dialog.ts
var c = [], l = /* @__PURE__ */ new WeakMap(), u = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])";
function d(e) {
	return Array.from(e.querySelectorAll(u)).filter((e) => !e.hidden && !e.closest("[inert], [hidden]") && e.getClientRects().length > 0);
}
function f(e, t, n = () => !0) {
	let r = e.ownerDocument, i = r.activeElement instanceof HTMLElement ? r.activeElement : null, a = {
		dialog: e,
		owner: r,
		previous: i
	};
	c.some((e) => e.owner === r) || (l.set(r, r.body.style.overflow), r.body.style.overflow = "hidden"), c.push(a);
	let o = () => c.filter((e) => e.owner === r).at(-1) === a, s = () => (d(e)[0] || e).focus({ preventScroll: !0 }), u = (i) => {
		if (!o()) return;
		if (i.key === "Escape" && n()) {
			i.preventDefault(), t();
			return;
		}
		if (i.key !== "Tab") return;
		let a = d(e);
		if (!a.length) {
			i.preventDefault(), e.focus();
			return;
		}
		let s = r.activeElement, c = s instanceof HTMLElement ? a.indexOf(s) : -1;
		(c < 0 || !i.shiftKey && c === a.length - 1 || i.shiftKey && c === 0) && (i.preventDefault(), (i.shiftKey ? a[a.length - 1] : a[0])?.focus({ preventScroll: !0 }));
	}, f = (t) => {
		o() && t.target instanceof Node && !e.contains(t.target) && s();
	};
	return r.addEventListener("keydown", u), r.addEventListener("focusin", f), s(), () => {
		let e = o();
		r.removeEventListener("keydown", u), r.removeEventListener("focusin", f);
		let t = c.indexOf(a);
		t >= 0 && c.splice(t, 1), c.some((e) => e.owner === r) || (r.body.style.overflow = l.get(r) ?? "", l.delete(r)), e && i?.isConnected && i.focus({ preventScroll: !0 });
	};
}
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/addComma/addComma.js
var p = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function(e) {
		if (e == null || e === "") return "";
		var t = typeof e == "string" ? Number(e.replace(/,/g, "")) : e;
		return isNaN(t) ? String(e) : t.toLocaleString();
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/formatDate/formatDate.js
m = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function(e, t) {
		var n = {
			YYYY: e.getFullYear().toString(),
			MM: String(e.getMonth() + 1).padStart(2, "0"),
			DD: String(e.getDate()).padStart(2, "0"),
			HH: String(e.getHours()).padStart(2, "0"),
			mm: String(e.getMinutes()).padStart(2, "0"),
			ss: String(e.getSeconds()).padStart(2, "0")
		};
		return t.replace(/YYYY|MM|DD|HH|mm|ss/g, function(e) {
			return n[e];
		});
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/typecheck/isUndefined/isUndefined.js
h = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function(e) {
		return e === void 0;
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/timeAgo/timeAgo.js
g = /* @__PURE__ */ e(((e) => {
	var t;
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0;
	var n = (t = h()) && t.__esModule ? t : { default: t }, r = {
		en: {
			seconds: "seconds ago",
			minutes: "minutes ago",
			hours: "hours ago",
			days: "days ago",
			months: "months ago",
			years: "years ago"
		},
		ko: {
			seconds: "초 전",
			minutes: "분 전",
			hours: "시간 전",
			days: "일 전",
			months: "개월 전",
			years: "년 전"
		}
	};
	e.default = function(e) {
		var t = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : "en", i = /* @__PURE__ */ new Date(), a = new Date(e);
		if (isNaN(a.getTime())) return "";
		var o = Math.floor((i.getTime() - a.getTime()) / 1e3), s = Math.max(0, o), c = (0, n.default)(r[t]) ? r.en : r[t];
		if (s < 60) return `${s} ${c.seconds}`;
		var l = Math.floor(s / 60);
		if (l < 60) return `${l} ${c.minutes}`;
		var u = Math.floor(l / 60);
		if (u < 24) return `${u} ${c.hours}`;
		var d = Math.floor(u / 24);
		if (d < 30) return `${d} ${c.days}`;
		var f = Math.floor(d / 30);
		return f < 12 ? `${f} ${c.months}` : `${Math.floor(f / 12)} ${c.years}`;
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/camelCase/camelCase.js
_ = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function() {
		return (arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "").toLowerCase().trim().replace(/[-_\W]+/g, " ").replace(/\s+(.)(\w*)/g, function(e, t, n) {
			return t.toUpperCase() + n;
		}).replace(/\s/g, "").replace(/^\w/, function(e) {
			return e.toLowerCase();
		});
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/pascalCase/pascalCase.js
v = /* @__PURE__ */ e(((e) => {
	var t;
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0;
	var n = (t = _()) && t.__esModule ? t : { default: t };
	e.default = function() {
		var e = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "", t = (0, n.default)(e);
		return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/snakeCase/snakeCase.js
y = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function() {
		var e = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "";
		return typeof e == "string" ? e.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().replace(/[-_\W]+/g, " ").trim().replace(/\s+/g, "_") : "";
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/kebabCase/kebabCase.js
ee = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.kebabCase = e.default = void 0;
	var t = function() {
		var e = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "";
		return typeof e == "string" ? e.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().replace(/[-_\W]+/g, " ").trim().replace(/\s+/g, "-") : "";
	};
	e.kebabCase = t, e.default = t;
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/formatClass/formatClass.js
te = /* @__PURE__ */ e(((e) => {
	function t(e, t) {
		var r = typeof Symbol < "u" && e[Symbol.iterator] || e["@@iterator"];
		if (!r) {
			if (Array.isArray(e) || (r = function(e, t) {
				if (e) {
					if (typeof e == "string") return n(e, t);
					var r = Object.prototype.toString.call(e).slice(8, -1);
					if (r === "Object" && e.constructor && (r = e.constructor.name), r === "Map" || r === "Set") return Array.from(e);
					if (r === "Arguments" || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(r)) return n(e, t);
				}
			}(e)) || t && e && typeof e.length == "number") {
				r && (e = r);
				var i = 0, a = function() {};
				return {
					s: a,
					n: function() {
						return i >= e.length ? { done: !0 } : {
							done: !1,
							value: e[i++]
						};
					},
					e: function(e) {
						throw e;
					},
					f: a
				};
			}
			throw TypeError("Invalid attempt to iterate non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.");
		}
		var o = !0, s = !1, c;
		return {
			s: function() {
				r = r.call(e);
			},
			n: function() {
				var e = r.next();
				return o = e.done, e;
			},
			e: function(e) {
				s = !0, c = e;
			},
			f: function() {
				try {
					!o && r.return != null && r.return();
				} finally {
					if (s) throw c;
				}
			}
		};
	}
	function n(e, t) {
		(t == null || t > e.length) && (t = e.length);
		for (var n = 0, r = Array(t); n < t; n++) r[n] = e[n];
		return r;
	}
	function r(e) {
		"@babel/helpers - typeof";
		return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(e) {
			return typeof e;
		} : function(e) {
			return e && typeof Symbol == "function" && e.constructor === Symbol && e !== Symbol.prototype ? "symbol" : typeof e;
		}, r(e);
	}
	function i() {
		for (var e = [], n = function(t) {
			t !== "" && t != null && e.push(String(t));
		}, i = function e(i) {
			if (i || i === 0) {
				var a = r(i);
				if (a === "string" || a === "number") n(i);
				else if (Array.isArray(i)) {
					var o = t(i), s;
					try {
						for (o.s(); !(s = o.n()).done;) e(s.value);
					} catch (e) {
						o.e(e);
					} finally {
						o.f();
					}
				} else if (a === "object") for (var c in i) Object.prototype.hasOwnProperty.call(i, c) && i[c] && n(c);
			}
		}, a = [...arguments], o = 0, s = a; o < s.length; o++) i(s[o]);
		return e.join(" ");
	}
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = e.cx = void 0, e.cx = i, e.default = i;
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/formatBytes/formatBytes.js
ne = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function(e) {
		var t = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 2;
		if (e === 0 || typeof e != "number" || isNaN(e) || e < 0) return "0 B";
		var n = t < 0 ? 0 : t, r = [
			"B",
			"KB",
			"MB",
			"GB",
			"TB",
			"PB",
			"EB",
			"ZB",
			"YB"
		], i = Math.floor(Math.log(e) / Math.log(1024)), a = Math.min(i, r.length - 1);
		return `${parseFloat((e / 1024 ** a).toFixed(n))} ${r[a]}`;
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/mask/mask.js
re = /* @__PURE__ */ e(((e) => {
	function t(e) {
		"@babel/helpers - typeof";
		return t = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(e) {
			return typeof e;
		} : function(e) {
			return e && typeof Symbol == "function" && e.constructor === Symbol && e !== Symbol.prototype ? "symbol" : typeof e;
		}, t(e);
	}
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function(e) {
		var n = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
		if (typeof e != "string" || e.length === 0) return "";
		if (n === "email") {
			var r = e.indexOf("@");
			if (r <= 1) return e;
			var i = e.slice(0, r), a = e.slice(r), o = Math.min(2, Math.floor(i.length / 2)), s = "*".repeat(Math.max(1, i.length - o));
			return `${i.slice(0, o)}${s}${a}`;
		}
		if (n === "phone") {
			if (e.includes("-")) {
				var c = e.split("-");
				if (c.length === 3) return `${c[0]}-${"*".repeat(c[1].length)}-${c[2]}`;
			}
			if (e.length >= 10) {
				var l = e.slice(0, 3), u = e.slice(-4), d = e.length - l.length - u.length;
				return `${l}${"*".repeat(d)}${u}`;
			}
		}
		var f = t(n) === "object" ? n : {}, p = f.start, m = p === void 0 ? 0 : p, h = f.end, g = h === void 0 ? e.length : h, _ = f.maskChar, v = _ === void 0 ? "*" : _, y = Math.max(0, Math.min(m, e.length)), ee = Math.max(y, Math.min(g, e.length));
		return `${e.slice(0, y)}${v.repeat(ee - y)}${e.slice(ee)}`;
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/truncate/truncate.js
ie = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.default = void 0, e.default = function(e, t) {
		var n = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : "...";
		if (typeof e != "string" || e.length === 0 || t <= 0) return "";
		if (e.length <= t) return e;
		var r = n.length;
		return t <= r ? n.slice(0, t) : `${e.slice(0, t - r)}${n}`;
	};
})), 
// ../../node_modules/.pnpm/isa-util@1.1.1/node_modules/isa-util/dist/format/escapeHtml/escapeHtml.js
ae = /* @__PURE__ */ e(((e) => {
	Object.defineProperty(e, "__esModule", { value: !0 }), e.unescapeHtml = e.escapeHtml = void 0;
	var t = {
		"&": "&amp;",
		"<": "&lt;",
		">": "&gt;",
		"\"": "&quot;",
		"'": "&#39;"
	}, n = {
		"&amp;": "&",
		"&lt;": "<",
		"&gt;": ">",
		"&quot;": "\"",
		"&#39;": "'",
		"&#x27;": "'"
	};
	e.escapeHtml = function() {
		var e = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "";
		return typeof e != "string" || !e ? "" : e.replace(/[&<>"']/g, function(e) {
			return t[e] || e;
		});
	}, e.unescapeHtml = function() {
		var e = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "";
		return typeof e != "string" || !e ? "" : e.replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, function(e) {
			return n[e] || e;
		});
	};
})), 
// lib/components/box/box.css
b = (/* @__PURE__ */ e(((e) => {
	function t(e) {
		"@babel/helpers - typeof";
		return t = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(e) {
			return typeof e;
		} : function(e) {
			return e && typeof Symbol == "function" && e.constructor === Symbol && e !== Symbol.prototype ? "symbol" : typeof e;
		}, t(e);
	}
	Object.defineProperty(e, "__esModule", { value: !0 }), Object.defineProperty(e, "addComma", {
		enumerable: !0,
		get: function() {
			return n.default;
		}
	}), Object.defineProperty(e, "camelCase", {
		enumerable: !0,
		get: function() {
			return a.default;
		}
	}), Object.defineProperty(e, "cx", {
		enumerable: !0,
		get: function() {
			return l.cx;
		}
	}), e.default = void 0, Object.defineProperty(e, "escapeHtml", {
		enumerable: !0,
		get: function() {
			return h.escapeHtml;
		}
	}), Object.defineProperty(e, "formatBytes", {
		enumerable: !0,
		get: function() {
			return u.default;
		}
	}), Object.defineProperty(e, "formatClass", {
		enumerable: !0,
		get: function() {
			return l.default;
		}
	}), Object.defineProperty(e, "formatDate", {
		enumerable: !0,
		get: function() {
			return r.default;
		}
	}), Object.defineProperty(e, "kebabCase", {
		enumerable: !0,
		get: function() {
			return c.default;
		}
	}), Object.defineProperty(e, "mask", {
		enumerable: !0,
		get: function() {
			return d.default;
		}
	}), Object.defineProperty(e, "pascalCase", {
		enumerable: !0,
		get: function() {
			return o.default;
		}
	}), Object.defineProperty(e, "snakeCase", {
		enumerable: !0,
		get: function() {
			return s.default;
		}
	}), Object.defineProperty(e, "timeAgo", {
		enumerable: !0,
		get: function() {
			return i.default;
		}
	}), Object.defineProperty(e, "truncate", {
		enumerable: !0,
		get: function() {
			return f.default;
		}
	}), Object.defineProperty(e, "unescapeHtml", {
		enumerable: !0,
		get: function() {
			return h.unescapeHtml;
		}
	});
	var n = x(p()), r = x(m()), i = x(g()), a = x(_()), o = x(v()), s = x(y()), c = x(ee()), l = function(e, n) {
		if (e && e.__esModule) return e;
		if (e === null || t(e) !== "object" && typeof e != "function") return { default: e };
		var r = b(n);
		if (r && r.has(e)) return r.get(e);
		var i = {}, a = Object.defineProperty && Object.getOwnPropertyDescriptor;
		for (var o in e) if (o !== "default" && Object.prototype.hasOwnProperty.call(e, o)) {
			var s = a ? Object.getOwnPropertyDescriptor(e, o) : null;
			s && (s.get || s.set) ? Object.defineProperty(i, o, s) : i[o] = e[o];
		}
		return i.default = e, r && r.set(e, i), i;
	}(te()), u = x(ne()), d = x(re()), f = x(ie()), h = ae();
	function b(e) {
		if (typeof WeakMap != "function") return null;
		var t = /* @__PURE__ */ new WeakMap(), n = /* @__PURE__ */ new WeakMap();
		return (b = function(e) {
			return e ? n : t;
		})(e);
	}
	function x(e) {
		return e && e.__esModule ? e : { default: e };
	}
	e.default = Object.freeze({
		addComma: n.default,
		formatDate: r.default,
		timeAgo: i.default,
		camelCase: a.default,
		pascalCase: o.default,
		snakeCase: s.default,
		kebabCase: c.default,
		formatClass: l.default,
		cx: l.cx,
		formatBytes: u.default,
		mask: d.default,
		truncate: f.default,
		escapeHtml: h.escapeHtml,
		unescapeHtml: h.unescapeHtml
	});
})))(), 
// lib/components/box/box.spec.tsx
x = {
	name: "ash-box",
	defaultProps: {
		void: "medium",
		pressure: "fine",
		bleed: !1,
		className: ""
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("box-mounted", {
				void: e.props.void,
				pressure: e.props.pressure
			});
		},
		onUpdate: (e, t, n) => {
			(e.void !== t.void || e.pressure !== t.pressure) && n.emit("box-change", {
				void: t.void,
				pressure: t.pressure
			});
		}
	},
	render: (e, t, n) => /* @__PURE__ */ o("div", {
		className: (0, b.cx)([
			"ash-box",
			`ash-void-${e.void || "medium"}`,
			`ash-pressure-${e.pressure || "fine"}`,
			e.bleed ? "ash-bleed" : "",
			e.className || ""
		]),
		onClick: () => {
			n.emit("click"), e.onClick?.();
		}
	}, e.children)
}, 
// lib/components/box/Box.tsx
r = t(x), se = (e) => x.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/surface/surface.spec.tsx
S = {
	name: "ash-surface",
	defaultProps: {
		variant: "subtle",
		void: "medium",
		pressure: "fine",
		bleed: !1,
		className: ""
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("surface-mounted", { variant: e.props.variant });
		},
		onUpdate: (e, t, n) => {
			e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			});
		}
	},
	render: (e, t, n) => /* @__PURE__ */ o("div", { className: (0, b.cx)([
		"ash-surface",
		`ash-variant-${e.variant || "subtle"}`,
		`ash-void-${e.void || "medium"}`,
		`ash-pressure-${e.pressure || "fine"}`,
		e.bleed ? "ash-bleed" : "",
		e.className || ""
	]) }, e.children)
}, 
// lib/components/surface/Surface.tsx
ce = t(S), le = (e) => S.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/layout/layout.spec.tsx
C = {
	name: "ash-layout",
	defaultProps: {
		direction: "row",
		justify: "start",
		align: "stretch",
		gap: "medium",
		wrap: !1,
		className: ""
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("layout-mounted", {
				direction: e.props.direction,
				gap: e.props.gap
			});
		},
		onUpdate: (e, t, n) => {
			(e.direction !== t.direction || e.gap !== t.gap) && n.emit("layout-change", {
				direction: t.direction,
				gap: t.gap
			});
		}
	},
	render: (e, t, n) => /* @__PURE__ */ o("div", { className: (0, b.cx)([
		"ash-layout",
		`ash-direction-${e.direction || "row"}`,
		`ash-justify-${e.justify || "start"}`,
		`ash-align-${e.align || "stretch"}`,
		`ash-gap-${e.gap || "medium"}`,
		e.wrap ? "ash-wrap" : "",
		e.className || ""
	]) }, e.children)
}, 
// lib/components/layout/Layout.tsx
ue = t(C), de = (e) => C.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/divider/divider.spec.tsx
w = {
	name: "ash-divider",
	defaultProps: {
		orientation: "horizontal",
		nongdam: "dam",
		className: ""
	},
	observedAttributes: ["orientation", "nongdam"],
	parseAttribute(e, t) {
		if (t !== null) return t;
	},
	getInitialState() {
		return {};
	},
	render(e) {
		let t = e.orientation || "horizontal", n = e.nongdam || "dam", r = t === "horizontal" && !!e.children;
		return /* @__PURE__ */ o("div", {
			role: "separator",
			"aria-orientation": t,
			className: (0, b.cx)("ash-divider-root", `ash-divider-${t}`, `ash-divider-nongdam-${n}`, r && "ash-divider-with-label", e.className)
		}, r && /* @__PURE__ */ o("span", { className: "ash-divider-label" }, e.children));
	}
}, 
// lib/components/divider/Divider.tsx
et = t(w), tt = (e) => w.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/typography/typography.spec.tsx
T = {
	name: "ash-typography",
	defaultProps: {
		variant: "body1",
		className: ""
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("typography-mounted", { variant: e.props.variant });
		},
		onUpdate: (e, t, n) => {
			e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			});
		}
	},
	render: (e, t, n) => {
		let r = e.variant || "body1", i = [
			"h1",
			"h2",
			"h3",
			"h4",
			"h5",
			"h6"
		].includes(r);
		return /* @__PURE__ */ o(e.as || (i ? r : "p"), { className: (0, b.cx)([
			"ash-typography",
			`ash-typography-variant-${r}`,
			e.className || ""
		]) }, e.children);
	}
}, 
// lib/components/typography/Typography.tsx
nt = t(T), E = (e) => T.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/button/button.spec.tsx
D = {
	name: "ash-button",
	defaultProps: {
		variant: "primary",
		size: "md",
		pressure: "light",
		kiun: "gentle",
		bleed: !1,
		rounded: !1,
		disabled: !1
	},
	initialState: () => ({ isPressed: !1 }),
	lifecycle: {
		onMount: (e) => {},
		onUpdate: (e, t, n) => {
			e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			}), e.size !== t.size && n.emit("size-change", {
				from: e.size,
				to: t.size
			});
		}
	},
	render: (e, t, n) => {
		let r = e.variant || "primary", i = e.size || "md", a = e.pressure || "light", s = e.kiun || "gentle", c = e.bleed, l = e.rounded, u = e.disabled;
		return /* @__PURE__ */ o("button", {
			type: "button",
			className: (0, b.cx)([
				"ash-btn",
				`ash-variant-${r}`,
				`ash-size-${i}`,
				`ash-pressure-${a}`,
				`ash-kiun-${s}`,
				c ? "ash-bleed" : "",
				l ? "ash-rounded" : "",
				t?.isPressed ? "ash-pressed" : ""
			]),
			disabled: u,
			onClick: (t) => {
				u ? (t.preventDefault(), t.stopPropagation()) : (n.emit("click", t), e.onClick?.(t));
			}
		}, e.children);
	}
}, 
// lib/components/button/Button.tsx
rt = t(D), it = (e) => D.render(e, { isPressed: !1 }, {
	element: null,
	props: e,
	state: { isPressed: !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/badge/badge.spec.tsx
O = {
	name: "ash-badge",
	defaultProps: {
		variant: "wood",
		size: "md",
		className: "",
		rounded: !1
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("badge-mounted", { variant: e.props.variant || "wood" });
		},
		onUpdate: (e, t, n) => {
			e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			});
		}
	},
	render: (e, t, n) => /* @__PURE__ */ o("span", { className: (0, b.cx)([
		"ash-badge",
		`ash-variant-${e.variant || "wood"}`,
		`ash-size-${e.size || "md"}`,
		e.className || "",
		e.rounded ? "ash-rounded" : ""
	]) }, e.children)
}, 
// lib/components/badge/Badge.tsx
at = t(O), ot = (e) => O.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/tag/tag.spec.tsx
k = {
	name: "ash-tag",
	defaultProps: {
		variant: "metal",
		size: "medium",
		className: ""
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("tag-mounted", { variant: e.props.variant });
		},
		onUpdate: (e, t, n) => {
			e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			});
		}
	},
	render: (e, t, n) => /* @__PURE__ */ o("span", { className: (0, b.cx)([
		"ash-tag",
		`ash-variant-${e.variant || "metal"}`,
		`ash-size-${e.size || "medium"}`,
		e.onRemove ? "ash-removable" : "",
		e.className || ""
	]) }, /* @__PURE__ */ o("span", { className: "ash-tag-text" }, e.children), e.onRemove && /* @__PURE__ */ o("button", {
		type: "button",
		className: "ash-tag-remove",
		onClick: (t) => {
			t.stopPropagation(), n.emit("remove"), e.onRemove?.();
		},
		"aria-label": "Remove tag"
	}, /* @__PURE__ */ o("span", { className: "ash-tag-remove-icon" })))
}, 
// lib/components/tag/Tag.tsx
st = t(k), ct = (e) => k.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/card/card.spec.tsx
A = {
	name: "ash-card",
	defaultProps: {
		elevation: "dam-muk",
		className: ""
	},
	initialState: () => ({ isHovered: !1 }),
	lifecycle: {
		onMount: (e) => {
			e.emit("card-mounted", { elevation: e.props.elevation });
		},
		onUpdate: (e, t, n) => {
			e.elevation !== t.elevation && n.emit("elevation-change", {
				from: e.elevation,
				to: t.elevation
			});
		}
	},
	render: (e, t, n) => {
		let r = !!e.onClick, i = e.elevation || "dam-muk";
		return /* @__PURE__ */ o("div", {
			className: (0, b.cx)([
				"ash-card",
				`ash-elevation-${i}`,
				r ? "ash-clickable" : "",
				e.className || ""
			]),
			onClick: (t) => {
				r && (n.emit("click", t), e.onClick?.());
			}
		}, e.media && /* @__PURE__ */ o("div", { className: "ash-card-media" }, e.media), e.subtitle && /* @__PURE__ */ o("span", { className: "ash-card-subtitle" }, e.subtitle), e.title && /* @__PURE__ */ o("h3", { className: "ash-card-title" }, e.title), e.children && /* @__PURE__ */ o("div", { className: "ash-card-body" }, e.children), e.footer && /* @__PURE__ */ o("div", { className: "ash-card-footer" }, e.footer));
	}
}, 
// lib/components/card/Card.tsx
lt = t(A), ut = (e) => A.render(e, { isHovered: !1 }, {
	element: null,
	props: e,
	state: { isHovered: !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/avatar/avatar.spec.tsx
j = {
	name: "ash-avatar",
	defaultProps: {
		size: "md",
		variant: "circle",
		alt: "",
		className: ""
	},
	observedAttributes: [
		"src",
		"alt",
		"name",
		"size",
		"variant"
	],
	parseAttribute(e, t) {
		if (t !== null) return t;
	},
	getInitialState() {
		return { hasError: !1 };
	},
	render(e, t, n) {
		let r = e.size || "md", i = e.variant || "circle", a = !!e.src && !t?.hasError;
		return /* @__PURE__ */ o("div", {
			className: (0, b.cx)("ash-avatar-root", `ash-avatar-size-${r}`, `ash-avatar-${i}`, e.className),
			role: "img",
			"aria-label": e.alt || e.name || "avatar"
		}, a ? /* @__PURE__ */ o("img", {
			src: e.src,
			alt: e.alt || e.name || "",
			className: "ash-avatar-img",
			onError: () => {
				n?.setState && n.setState({ hasError: !0 });
			}
		}) : /* @__PURE__ */ o("span", { className: "ash-avatar-fallback" }, e.children || ((e) => {
			if (!e) return "";
			let t = e.trim();
			return t.length <= 2 ? t : t.slice(0, 2);
		})(e.name)));
	}
}, 
// lib/components/avatar/Avatar.tsx
dt = t(j), en = (e) => j.render(e, { hasError: !1 }, {
	element: null,
	props: e,
	state: { hasError: !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/accordion/accordion.spec.tsx
M = {
	name: "ash-accordion",
	defaultProps: {
		items: [],
		multiple: !1,
		className: ""
	},
	observedAttributes: ["multiple"],
	parseAttribute(e, t) {
		if (t !== null) return e === "multiple" ? t !== "false" : t;
	},
	getInitialState(e) {
		let t = (e.items || []).filter((e) => e.defaultOpen).map((e) => e.id);
		return { openIds: e.multiple ? t : t.slice(0, 1) };
	},
	render(e, t, n) {
		let r = e.items || [], i = t?.openIds || [], a = !!e.multiple, s = (t) => {
			let r;
			r = a ? i.includes(t) ? i.filter((e) => e !== t) : [...i, t] : i.includes(t) ? [] : [t], n?.setState && n.setState({ openIds: r }), e.onChange && e.onChange(r), n?.emit && n.emit("change", { openIds: r });
		};
		return /* @__PURE__ */ o("div", { className: (0, b.cx)("ash-accordion-root", e.className) }, r.map((e) => {
			let t = i.includes(e.id);
			return /* @__PURE__ */ o("div", {
				key: e.id,
				className: (0, b.cx)("ash-accordion-item", t && "ash-accordion-open")
			}, /* @__PURE__ */ o("button", {
				type: "button",
				className: "ash-accordion-header",
				"aria-expanded": t,
				onClick: () => s(e.id)
			}, /* @__PURE__ */ o("span", null, e.title), /* @__PURE__ */ o("span", {
				className: "ash-accordion-chevron",
				"aria-hidden": "true"
			}, /* @__PURE__ */ o("svg", {
				width: "14",
				height: "14",
				viewBox: "0 0 14 14",
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "1.5",
				"stroke-linecap": "round",
				"stroke-linejoin": "round"
			}, /* @__PURE__ */ o("polyline", { points: "3.5 5.25 7 8.75 10.5 5.25" })))), /* @__PURE__ */ o("div", {
				className: "ash-accordion-panel",
				role: "region"
			}, e.content));
		}));
	}
}, 
// lib/components/accordion/Accordion.tsx
tn = t(M), nn = (e) => {
	let t = (e.items || []).filter((e) => e.defaultOpen).map((e) => e.id);
	return M.render(e, { openIds: e.multiple ? t : t.slice(0, 1) }, {
		element: null,
		props: e,
		state: { openIds: e.multiple ? t : t.slice(0, 1) },
		setState: () => {},
		emit: () => {}
	});
}, 
// lib/components/alert/alert.spec.tsx
N = {
	name: "ash-alert",
	defaultProps: {
		variant: "primary",
		duration: 0,
		className: ""
	},
	initialState: () => ({ isVisible: !0 }),
	lifecycle: {
		onMount: (e) => {
			if (e.emit("alert-mounted", { variant: e.props.variant }), e.props.duration && e.props.duration > 0) {
				let t = setTimeout(() => {
					e.setState({ isVisible: !1 }), e.emit("close", { reason: "timeout" }), e.props.onClose?.();
				}, e.props.duration);
				return () => clearTimeout(t);
			}
		},
		onUpdate: (e, t, n) => {
			e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			});
		}
	},
	render: (e, t, n) => {
		if (t && t.isVisible === !1) return null;
		let r = e.variant || "primary";
		return /* @__PURE__ */ o("div", {
			className: (0, b.cx)([
				"ash-alert",
				`ash-variant-${r}`,
				e.className || ""
			]),
			role: "alert"
		}, /* @__PURE__ */ o("div", { className: "ash-alert-ink-line" }), /* @__PURE__ */ o("div", { className: "ash-alert-content" }, e.title && /* @__PURE__ */ o("h6", { className: "ash-alert-title" }, e.title), /* @__PURE__ */ o("div", { className: "ash-alert-description" }, e.children)), e.onClose && /* @__PURE__ */ o("button", {
			type: "button",
			className: "ash-alert-close",
			onClick: (t) => {
				t.preventDefault(), n.setState({ isVisible: !1 }), n.emit("close", { reason: "user" }), e.onClose?.();
			},
			"aria-label": "Close"
		}, "✕"));
	}
}, 
// lib/components/alert/Alert.tsx
rn = t(N), an = (e) => N.render(e, { isVisible: !0 }, {
	element: null,
	props: e,
	state: { isVisible: !0 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/toast/toast.spec.tsx
P = {
	name: "ash-toast",
	defaultProps: {
		variant: "info",
		closable: !0,
		className: ""
	},
	observedAttributes: [
		"variant",
		"title",
		"message",
		"closable"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "closable" ? t !== "false" : t;
	},
	getInitialState() {
		return { isVisible: !0 };
	},
	render(e, t, n) {
		if (!(t?.isVisible ?? !0)) return null;
		let r = e.variant || "info", i = e.closable !== !1;
		return /* @__PURE__ */ o("div", {
			role: "alert",
			className: (0, b.cx)("ash-toast-root", `ash-toast-${r}`, e.className)
		}, /* @__PURE__ */ o("span", {
			className: "ash-toast-icon",
			"aria-hidden": "true"
		}, (() => {
			switch (r) {
				case "success": return /* @__PURE__ */ o("svg", {
					width: "18",
					height: "18",
					viewBox: "0 0 16 16",
					fill: "none",
					stroke: "currentColor",
					"stroke-width": "1.6",
					"stroke-linecap": "round",
					"stroke-linejoin": "round"
				}, /* @__PURE__ */ o("circle", {
					cx: "8",
					cy: "8",
					r: "7"
				}), /* @__PURE__ */ o("polyline", { points: "5 8 7 10 11 6" }));
				case "warning": return /* @__PURE__ */ o("svg", {
					width: "18",
					height: "18",
					viewBox: "0 0 16 16",
					fill: "none",
					stroke: "currentColor",
					"stroke-width": "1.6",
					"stroke-linecap": "round",
					"stroke-linejoin": "round"
				}, /* @__PURE__ */ o("polygon", { points: "8 1 15 14 1 14" }), /* @__PURE__ */ o("line", {
					x1: "8",
					y1: "6",
					x2: "8",
					y2: "9"
				}), /* @__PURE__ */ o("circle", {
					cx: "8",
					cy: "11.5",
					r: "0.5",
					fill: "currentColor"
				}));
				case "danger": return /* @__PURE__ */ o("svg", {
					width: "18",
					height: "18",
					viewBox: "0 0 16 16",
					fill: "none",
					stroke: "currentColor",
					"stroke-width": "1.6",
					"stroke-linecap": "round",
					"stroke-linejoin": "round"
				}, /* @__PURE__ */ o("circle", {
					cx: "8",
					cy: "8",
					r: "7"
				}), /* @__PURE__ */ o("line", {
					x1: "8",
					y1: "5",
					x2: "8",
					y2: "8.5"
				}), /* @__PURE__ */ o("circle", {
					cx: "8",
					cy: "11",
					r: "0.5",
					fill: "currentColor"
				}));
				default: return /* @__PURE__ */ o("svg", {
					width: "18",
					height: "18",
					viewBox: "0 0 16 16",
					fill: "none",
					stroke: "currentColor",
					"stroke-width": "1.6",
					"stroke-linecap": "round",
					"stroke-linejoin": "round"
				}, /* @__PURE__ */ o("circle", {
					cx: "8",
					cy: "8",
					r: "7"
				}), /* @__PURE__ */ o("line", {
					x1: "8",
					y1: "7.5",
					x2: "8",
					y2: "11.5"
				}), /* @__PURE__ */ o("circle", {
					cx: "8",
					cy: "5",
					r: "0.5",
					fill: "currentColor"
				}));
			}
		})()), /* @__PURE__ */ o("div", { className: "ash-toast-body" }, e.title && /* @__PURE__ */ o("div", { className: "ash-toast-title" }, e.title), e.message && /* @__PURE__ */ o("div", { className: "ash-toast-message" }, e.message), e.children), i && /* @__PURE__ */ o("button", {
			type: "button",
			className: "ash-toast-close",
			"aria-label": "닫기",
			onClick: () => {
				n?.setState && n.setState({ isVisible: !1 }), e.onClose && e.onClose(), n?.emit && n.emit("close", {});
			}
		}, /* @__PURE__ */ o("svg", {
			width: "14",
			height: "14",
			viewBox: "0 0 14 14",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "1.5",
			"stroke-linecap": "round"
		}, /* @__PURE__ */ o("line", {
			x1: "3",
			y1: "3",
			x2: "11",
			y2: "11"
		}), /* @__PURE__ */ o("line", {
			x1: "11",
			y1: "3",
			x2: "3",
			y2: "11"
		}))));
	}
}, 
// lib/components/toast/Toast.tsx
on = t(P), sn = (e) => P.render(e, { isVisible: !0 }, {
	element: null,
	props: e,
	state: { isVisible: !0 },
	setState: () => {},
	emit: () => {}
}), cn = (e) => {
	if (typeof document > "u") return;
	let t = document.getElementById("ash-toast-portal");
	t || (t = document.createElement("div"), t.id = "ash-toast-portal", t.style.cssText = "\n      position: fixed;\n      bottom: 24px;\n      right: 24px;\n      display: flex;\n      flex-direction: column;\n      gap: 12px;\n      z-index: 9999;\n      pointer-events: none;\n    ", document.body.appendChild(t));
	let n = document.createElement("div");
	n.style.pointerEvents = "auto";
	let r = sn({
		title: e.title,
		message: e.message,
		variant: e.variant || "info",
		closable: !0,
		onClose: () => {
			n.parentNode && n.parentNode.removeChild(n);
		}
	});
	if (r instanceof Node) {
		n.appendChild(r), t.appendChild(n);
		let i = e.duration ?? 4e3;
		i > 0 && setTimeout(() => {
			n.parentNode && n.parentNode.removeChild(n);
		}, i);
	}
}, 
// lib/components/progress/progress.spec.tsx
F = {
	name: "ash-progress",
	defaultProps: {
		value: 0,
		max: 100,
		variant: "wood",
		size: "medium",
		showValue: !1,
		className: ""
	},
	lifecycle: {
		onMount: (e) => {
			e.emit("progress-mounted", {
				value: e.props.value,
				max: e.props.max
			});
		},
		onUpdate: (e, t, n) => {
			e.value !== t.value && n.emit("value-change", {
				from: e.value,
				to: t.value
			});
		}
	},
	render: (e, t, n) => {
		let r = e.value ?? 0, i = e.max || 100, a = Math.min(Math.max(r / i * 100, 0), 100);
		return /* @__PURE__ */ o("div", {
			className: (0, b.cx)([
				"ash-progress",
				`ash-size-${e.size || "medium"}`,
				`ash-variant-${e.variant || "wood"}`,
				e.className || ""
			]),
			role: "progressbar",
			"aria-valuenow": r,
			"aria-valuemax": i
		}, (e.label || e.showValue) && /* @__PURE__ */ o("div", { className: "ash-progress-info" }, e.label && /* @__PURE__ */ o(E, { variant: "caption" }, e.label), e.showValue && /* @__PURE__ */ o(E, { variant: "overline" }, Math.round(a), "%")), /* @__PURE__ */ o("div", { className: "ash-progress-track" }, /* @__PURE__ */ o("div", {
			className: "ash-progress-fill",
			style: { width: `${a}%` }
		})));
	}
}, 
// lib/components/progress/Progress.tsx
ln = t(F), un = (e) => F.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
});
// lib/components/loading/indicators/EnsoIndicator.tsx
function dn() {
	return /* @__PURE__ */ o("div", {
		className: "ash-loading-indicator ash-indicator-enso",
		"aria-hidden": "true"
	}, /* @__PURE__ */ o("div", { className: "ash-enso-stroke" }));
}
// lib/components/loading/indicators/CycleIndicator.tsx
function er(e = {}) {
	return /* @__PURE__ */ o("div", {
		className: `ash-loading-indicator ash-indicator-cycle ${e.multiColor ? "ash-multicolor" : ""}`,
		"aria-hidden": "true"
	}, /* @__PURE__ */ o("div", { className: "ash-cycle-ring" }, /* @__PURE__ */ o("span", {
		className: "ash-cycle-bead ash-bead-1",
		"data-element": "wood"
	}), /* @__PURE__ */ o("span", {
		className: "ash-cycle-bead ash-bead-2",
		"data-element": "fire"
	}), /* @__PURE__ */ o("span", {
		className: "ash-cycle-bead ash-bead-3",
		"data-element": "earth"
	}), /* @__PURE__ */ o("span", {
		className: "ash-cycle-bead ash-bead-4",
		"data-element": "metal"
	}), /* @__PURE__ */ o("span", {
		className: "ash-cycle-bead ash-bead-5",
		"data-element": "water"
	})));
}
// lib/components/loading/indicators/RippleIndicator.tsx
function tr() {
	return /* @__PURE__ */ o("div", {
		className: "ash-loading-indicator ash-indicator-ripple",
		"aria-hidden": "true"
	}, /* @__PURE__ */ o("span", { className: "ash-ripple-wave ash-wave-1" }), /* @__PURE__ */ o("span", { className: "ash-ripple-wave ash-wave-2" }), /* @__PURE__ */ o("span", { className: "ash-ripple-wave ash-wave-3" }), /* @__PURE__ */ o("span", { className: "ash-ripple-core" }));
}
// lib/components/loading/indicators/YinYangIndicator.tsx
function nr() {
	return /* @__PURE__ */ o("div", {
		className: "ash-loading-indicator ash-indicator-yinyang",
		"aria-hidden": "true"
	}, /* @__PURE__ */ o("svg", {
		className: "ash-yinyang-svg",
		viewBox: "0 0 100 100",
		xmlns: "http://www.w3.org/2000/svg",
		fill: "none"
	}, /* @__PURE__ */ o("defs", null, /* @__PURE__ */ o("filter", {
		id: "ash-ink-blur",
		x: "-20%",
		y: "-20%",
		width: "140%",
		height: "140%"
	}, /* @__PURE__ */ o("feGaussianBlur", { stdDeviation: "1.5" }))), /* @__PURE__ */ o("g", { className: "ash-yinyang-group" }, /* @__PURE__ */ o("circle", {
		cx: "50",
		cy: "50",
		r: "48",
		className: "ash-yinyang-bg"
	}), /* @__PURE__ */ o("path", {
		d: "M 50,2 A 48,48 0 0 1 50,98 A 24,24 0 0 1 50,50 A 24,24 0 0 0 50,2 Z",
		className: "ash-yinyang-yin"
	}), /* @__PURE__ */ o("circle", {
		cx: "50",
		cy: "26",
		r: "7",
		className: "ash-yinyang-eye-yin"
	}), /* @__PURE__ */ o("circle", {
		cx: "50",
		cy: "74",
		r: "7",
		className: "ash-yinyang-eye-yang"
	}), /* @__PURE__ */ o("circle", {
		cx: "50",
		cy: "50",
		r: "48",
		className: "ash-yinyang-border"
	}))));
}
// lib/components/loading/indicators/PulseIndicator.tsx
function rr() {
	return /* @__PURE__ */ o("div", {
		className: "ash-loading-indicator ash-indicator-pulse",
		"aria-hidden": "true"
	}, /* @__PURE__ */ o("span", { className: "ash-pulse-dot ash-dot-1" }), /* @__PURE__ */ o("span", { className: "ash-pulse-dot ash-dot-2" }), /* @__PURE__ */ o("span", { className: "ash-pulse-dot ash-dot-3" }));
}
// lib/components/loading/loading.spec.tsx
var I = {
	name: "ash-loading",
	defaultProps: {
		type: "enso",
		size: "md",
		variant: "water",
		speed: "normal",
		multiColor: !1,
		label: "",
		className: ""
	},
	lifecycle: {
		onMount: (e) => (e.emit("loading-start", {
			type: e.props.type || "enso",
			variant: e.props.variant || "water"
		}), () => {
			e.emit("loading-end");
		}),
		onUpdate: (e, t, n) => {
			e.type !== t.type && n.emit("type-change", {
				from: e.type,
				to: t.type
			}), e.variant !== t.variant && n.emit("variant-change", {
				from: e.variant,
				to: t.variant
			}), e.size !== t.size && n.emit("size-change", {
				from: e.size,
				to: t.size
			});
		}
	},
	render: (e, t, n) => {
		let r = e.type || "enso", i = e.size || "md", a = e.variant || "water", s = e.speed || "normal", c = e.label || e.children, l = (0, b.cx)([
			"ash-loading",
			`ash-type-${r}`,
			`ash-size-${i}`,
			`ash-variant-${a}`,
			`ash-speed-${s}`,
			e.className || ""
		]), u;
		switch (r) {
			case "cycle":
				u = er({ multiColor: e.multiColor || !1 });
				break;
			case "ripple":
				u = tr();
				break;
			case "yinyang":
				u = nr();
				break;
			case "pulse":
				u = rr();
				break;
			default: u = dn();
		}
		return /* @__PURE__ */ o("div", {
			className: l,
			role: "status",
			"aria-live": "polite"
		}, u, c && /* @__PURE__ */ o("span", { className: "ash-loading-label" }, c));
	}
}, 
// lib/components/loading/Loading.tsx
ir = t(I), ar = (e) => I.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/command-palette/commands.ts
or = (e) => e.normalize("NFC").toLowerCase();
function sr(e, t, n) {
	let r = or(t.trim()), i = /* @__PURE__ */ new Map();
	for (let a of e) {
		if (!(n ? n(a, t) : !r || [
			a.label,
			a.group ?? "",
			...a.keywords ?? []
		].some((e) => or(e).includes(r)))) continue;
		let e = a.group ?? "";
		i.has(e) || i.set(e, []), i.get(e).push(a);
	}
	return {
		groups: i,
		enabled: Array.from(i.values()).flat().filter((e) => !e.disabled)
	};
}
function L(e, t, n = 0) {
	if (!e.length) return;
	let r = e.findIndex((e) => e.value === t);
	return r < 0 ? n < 0 ? e.at(-1) : e[0] : e[(r + n + e.length) % e.length];
}
// lib/components/command-palette/command-palette.spec.tsx
var cr = 0, R = {
	name: "ash-command-palette",
	defaultProps: {
		options: [],
		label: "Search commands",
		placeholder: "Type a command…",
		emptyText: "No matching commands",
		disabled: !1
	},
	initialState: () => ({
		listId: `ash-commands-${++cr}`,
		query: "",
		open: !1
	}),
	render(e, t, n) {
		let { listId: r } = t, i = /* @__PURE__ */ o("input", {
			role: "combobox",
			type: "text",
			autoComplete: "off",
			"aria-label": e.label,
			"aria-autocomplete": "list",
			"aria-controls": r,
			placeholder: e.placeholder,
			disabled: e.disabled,
			value: t.query
		}), a = /* @__PURE__ */ o("div", {
			role: "listbox",
			id: r,
			"aria-label": e.label
		}), s = /* @__PURE__ */ o("div", { role: "status" }), c = /* @__PURE__ */ o("div", { className: "ash-command" }, i, a, s), l = [], u, d = /* @__PURE__ */ new Map(), f = (e) => n.setState(e, { render: !1 });
		function p(e) {
			if (u?.setAttribute("aria-selected", "false"), u = e && d.get(e), f({ active: e?.value }), u) {
				u.setAttribute("aria-selected", "true"), i.setAttribute("aria-activedescendant", u.id);
				let e = a.getBoundingClientRect(), t = u.getBoundingClientRect();
				t.top < e.top ? a.scrollTop += t.top - e.top : t.bottom > e.bottom && (a.scrollTop += t.bottom - e.bottom);
			} else i.removeAttribute("aria-activedescendant");
		}
		function m(t) {
			t && !t.disabled && !e.disabled && n.state.open && (h(!1), n.emit("command-select", t.value));
		}
		function h(t, n, c = 0) {
			if (t &&= !e.disabled, f({ open: t }), i.setAttribute("aria-expanded", String(t)), a.hidden = !t, a.replaceChildren(), d.clear(), l = [], s.textContent = "", t) {
				let t = sr(Array.isArray(e.options) ? e.options : [], i.value, e.filter);
				l = t.enabled;
				for (let [e, n] of t.groups) {
					let t = e ? /* @__PURE__ */ o("div", {
						role: "group",
						"aria-label": e
					}, /* @__PURE__ */ o("div", {
						"aria-hidden": "true",
						className: "ash-command-heading"
					}, e)) : a;
					for (let e of n) {
						let n = /* @__PURE__ */ o("div", {
							role: "option",
							id: `${r}-${d.size}`,
							"aria-selected": "false",
							"aria-disabled": String(!!e.disabled),
							onMouseDown: (e) => e.preventDefault(),
							onClick: () => m(e)
						}, e.label);
						d.set(e, n), t.append(n);
					}
					e && a.append(t);
				}
				d.size || (s.textContent = e.emptyText ?? "");
			}
			p(L(l, n, c));
		}
		function g() {
			n.state.open || h(!0);
		}
		let _ = n.element?.querySelector("input") === document.activeElement;
		return i.addEventListener("focus", () => {
			_ || g(), _ = !1, n.state.open && p(L(l, n.state.active));
		}), i.addEventListener("click", g), i.addEventListener("blur", () => queueMicrotask(() => {
			i.isConnected && !i.matches(":focus") && h(!1);
		})), i.addEventListener("input", () => {
			f({ query: i.value }), h(!0), n.emit("query-change", i.value);
		}), i.addEventListener("keydown", (t) => {
			if (t.isComposing || t.keyCode === 229 || t.defaultPrevented || t.ctrlKey || t.metaKey || t.altKey || t.shiftKey || e.disabled) return;
			let { open: r, active: i } = n.state;
			if (t.key === "ArrowDown" || t.key === "ArrowUp") {
				t.preventDefault();
				let e = t.key === "ArrowDown" ? 1 : -1;
				r ? p(L(l, i, e)) : h(!0, void 0, e);
			} else r && t.key === "Enter" ? (t.preventDefault(), m(L(l, i))) : r && t.key === "Escape" && (t.preventDefault(), t.stopPropagation(), h(!1));
		}), h(t.open, t.active), c;
	}
}, 
// lib/components/command-palette/CommandPalette.tsx
lr = t(R), ur = (e) => {
	let t = document.createElement(R.name);
	return t.setProps(e), t;
}, 
// lib/components/field/field.spec.tsx
z = {
	name: "ash-field",
	defaultProps: {
		label: "",
		required: !1,
		error: !1,
		success: !1,
		className: ""
	},
	render: (e, t, n) => {
		let r = !!e.error, i = !!e.success, a = null, s = !1;
		if (e.count !== void 0 && e.count !== null) {
			if (typeof e.count == "object") {
				let t = e.count.current ?? 0, n = e.count.max;
				a = `${t}${n === void 0 ? "" : ` / ${n}`}`, n !== void 0 && t > n && (s = !0);
			} else if (typeof e.count == "string") {
				if (a = e.count, e.count.includes("/")) {
					let t = e.count.split("/").map((e) => parseInt(e.trim(), 10));
					!isNaN(t[0]) && !isNaN(t[1]) && t[0] > t[1] && (s = !0);
				}
			} else typeof e.count == "number" && (a = String(e.count));
		}
		let c = !!(e.label || a !== null);
		return /* @__PURE__ */ o("div", { className: (0, b.cx)([
			"ash-field",
			r ? "ash-has-error" : "",
			i ? "ash-has-success" : "",
			e.className || ""
		]) }, c && /* @__PURE__ */ o("div", { className: "ash-field-header" }, e.label && /* @__PURE__ */ o("div", { className: "ash-field-label-group" }, /* @__PURE__ */ o("label", {
			className: "ash-field-label",
			htmlFor: e.id
		}, e.label), e.required && /* @__PURE__ */ o("span", {
			className: "ash-field-required-dot",
			"aria-label": "필수 입력 항목",
			title: "필수 항목"
		})), a !== null && /* @__PURE__ */ o("span", {
			className: (0, b.cx)(["ash-field-counter", s ? "ash-counter-overflow" : ""]),
			"aria-live": "polite"
		}, a)), /* @__PURE__ */ o("div", { className: "ash-field-control" }, e.children), (r || i || e.helperText) && /* @__PURE__ */ o("div", { className: "ash-field-footer" }, r && e.errorMessage ? /* @__PURE__ */ o("span", {
			className: "ash-field-error",
			role: "alert"
		}, e.errorMessage) : i && e.successMessage ? /* @__PURE__ */ o("span", { className: "ash-field-success" }, e.successMessage) : e.helperText ? /* @__PURE__ */ o("span", { className: "ash-field-helper" }, e.helperText) : null));
	}
}, 
// lib/components/field/Field.tsx
dr = t(z), ei = (e) => z.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/input/input.spec.tsx
ti = {
	name: "ash-input",
	defaultProps: {
		defaultValue: "",
		placeholder: "",
		size: "md",
		hasError: !1,
		isSuccess: !1,
		clearable: !1,
		disabled: !1,
		readOnly: !1,
		type: "text",
		className: ""
	},
	initialState: (e) => ({ currentValue: e.value ?? e.defaultValue ?? "" }),
	lifecycle: {
		onMount: (e) => {
			e.props.value !== void 0 && e.setState({ currentValue: e.props.value }, { render: !1 });
		},
		onUpdate: (e, t, n) => {
			t.value !== void 0 && t.value !== e.value && n.setState({ currentValue: t.value }, { render: !1 }), e.hasError !== t.hasError && n.emit("error-state-change", { hasError: t.hasError });
		}
	},
	render: (e, t, n) => {
		let r = !!e.disabled, i = !!e.readOnly, a = !!e.hasError, s = !!e.isSuccess, c = e.size || "md", l = t?.currentValue ?? e.value ?? "", u = !(!e.clearable || r || i);
		return /* @__PURE__ */ o("div", { className: (0, b.cx)([
			"ash-input-root",
			`ash-size-${c}`,
			a ? "ash-error" : "",
			s ? "ash-success" : "",
			r ? "ash-disabled" : "",
			e.className || ""
		]) }, e.prefix && /* @__PURE__ */ o("span", { className: "ash-input-prefix" }, e.prefix), /* @__PURE__ */ o("input", {
			id: e.id,
			name: e.name,
			type: e.type || "text",
			className: "ash-input-field",
			value: l,
			placeholder: e.placeholder || "",
			disabled: r,
			readOnly: i,
			required: e.required,
			"aria-label": e.ariaLabel,
			"aria-invalid": a || void 0,
			onInput: (t) => {
				let r = t.target.value;
				n.element && t.stopPropagation();
				let i = t.target.closest(".ash-input-root")?.querySelector(".ash-input-clear-btn");
				i && (i.hidden = !r), n.setState({ currentValue: r }, { render: !1 }), n.emit("input", r), e.onInput?.(r, t);
			},
			onChange: (t) => {
				let r = t.target.value;
				n.element && t.stopPropagation(), n.emit("change", r), e.onChange?.(r, t);
			}
		}), (u || e.suffix) && /* @__PURE__ */ o("span", { className: "ash-input-suffix" }, u && /* @__PURE__ */ o("button", {
			type: "button",
			className: "ash-input-clear-btn",
			onClick: (t) => {
				t.stopPropagation();
				let r = t.currentTarget.closest(".ash-input-root")?.querySelector("input");
				r && (r.value = "", r.focus()), t.currentTarget.hidden = !0, n.setState({ currentValue: "" }, { render: !1 }), n.emit("input", ""), n.emit("change", ""), e.onInput?.("", t), e.onChange?.("", t), e.onClear?.();
			},
			"aria-label": "입력 내용 지우기",
			hidden: !l
		}, "✕"), e.suffix));
	}
}, 
// lib/components/input/Input.tsx
ni = t(ti), ri = (e) => ti.render(e, { currentValue: e.value ?? e.defaultValue ?? "" }, {
	element: null,
	props: e,
	state: { currentValue: e.value ?? e.defaultValue ?? "" },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/textarea/textarea.spec.tsx
B = {
	name: "ash-textarea",
	defaultProps: {
		defaultValue: "",
		placeholder: "",
		rows: 4,
		size: "md",
		variant: "byeok",
		resize: "vertical",
		hasError: !1,
		disabled: !1,
		readOnly: !1,
		className: ""
	},
	observedAttributes: [
		"value",
		"placeholder",
		"rows",
		"size",
		"variant",
		"resize",
		"maxlength",
		"disabled",
		"readonly"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "rows" || e === "maxlength" ? parseInt(t, 10) : e === "disabled" || e === "readonly" ? t !== "false" : t;
	},
	getInitialState(e) {
		return { currentValue: e.value ?? e.defaultValue ?? "" };
	},
	render(e, t, n) {
		let r = e.value === void 0 ? t?.currentValue ?? "" : e.value, i = e.size || "md", a = e.variant || "byeok", s = e.resize || "vertical";
		return /* @__PURE__ */ o("div", { className: (0, b.cx)("ash-textarea-root", `ash-variant-${a}`, e.hasError && "ash-textarea-error", e.disabled && "ash-textarea-disabled", e.className) }, /* @__PURE__ */ o("textarea", {
			id: e.id,
			name: e.name,
			className: (0, b.cx)("ash-textarea", `ash-size-${i}`, `ash-textarea-resize-${s}`),
			rows: e.rows,
			cols: e.cols,
			placeholder: e.placeholder,
			value: r,
			maxLength: e.maxLength,
			disabled: e.disabled,
			readOnly: e.readOnly,
			required: e.required,
			"aria-label": e.ariaLabel,
			"aria-invalid": e.hasError || void 0,
			onInput: (t) => {
				let r = t.target.value;
				n.element && t.stopPropagation(), n?.setState && n.setState({ currentValue: r }, { render: !1 }), e.onInput && e.onInput(r, t), n?.emit && n.emit("input", { value: r });
			},
			onChange: (t) => {
				let r = t.target.value;
				n.element && t.stopPropagation(), e.onChange && e.onChange(r, t), n?.emit && n.emit("change", { value: r });
			}
		}));
	}
}, 
// lib/components/textarea/Textarea.tsx
ii = t(B), ai = (e) => B.render(e, { currentValue: e.value ?? e.defaultValue ?? "" }, {
	element: null,
	props: e,
	state: { currentValue: e.value ?? e.defaultValue ?? "" },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/select/select.spec.tsx
V = {
	name: "ash-select",
	defaultProps: {
		defaultValue: "",
		placeholder: "",
		options: [],
		size: "md",
		variant: "byeok",
		hasError: !1,
		disabled: !1,
		className: ""
	},
	observedAttributes: [
		"value",
		"placeholder",
		"size",
		"variant",
		"disabled"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "disabled" ? t !== "false" : t;
	},
	getInitialState(e) {
		return { currentValue: e.value ?? e.defaultValue ?? "" };
	},
	render(e, t, n) {
		let r = e.value === void 0 ? t?.currentValue ?? "" : e.value, i = e.size || "md", a = e.variant || "byeok", s = e.options || [];
		return /* @__PURE__ */ o("div", { className: (0, b.cx)("ash-select-root", `ash-size-${i}`, `ash-variant-${a}`, e.hasError && "ash-select-error", e.disabled && "ash-select-disabled", e.className) }, /* @__PURE__ */ o("select", {
			id: e.id,
			name: e.name,
			className: (0, b.cx)("ash-select", `ash-size-${i}`),
			disabled: e.disabled,
			value: r,
			onChange: (t) => {
				let r = t.target.value;
				n.element && t.stopPropagation(), n?.setState && n.setState({ currentValue: r }), e.onChange && e.onChange(r), n?.emit && n.emit("change", { value: r });
			}
		}, e.placeholder && /* @__PURE__ */ o("option", {
			value: "",
			disabled: !0,
			selected: !r
		}, e.placeholder), s.length > 0 ? s.map((e) => /* @__PURE__ */ o("option", {
			value: e.value,
			disabled: e.disabled,
			selected: e.value === r
		}, e.label)) : e.children), /* @__PURE__ */ o("div", {
			className: "ash-select-arrow",
			"aria-hidden": "true"
		}, /* @__PURE__ */ o("svg", {
			width: "12",
			height: "12",
			viewBox: "0 0 12 12",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "1.2",
			"stroke-linecap": "round",
			"stroke-linejoin": "round"
		}, /* @__PURE__ */ o("polyline", { points: "3 4.5 6 7.5 9 4.5" }))));
	}
}, 
// lib/components/select/Select.tsx
oi = t(V), si = (e) => V.render(e, { currentValue: e.value ?? e.defaultValue ?? "" }, {
	element: null,
	props: e,
	state: { currentValue: e.value ?? e.defaultValue ?? "" },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/checkbox/checkbox.spec.tsx
H = {
	name: "ash-checkbox",
	defaultProps: {
		checked: void 0,
		defaultChecked: !1,
		indeterminate: !1,
		size: "md",
		variant: "byeok",
		disabled: !1,
		hasError: !1,
		className: ""
	},
	observedAttributes: [
		"checked",
		"indeterminate",
		"size",
		"variant",
		"disabled",
		"name",
		"value"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "checked" || e === "indeterminate" || e === "disabled" ? t !== "false" : t;
	},
	getInitialState(e) {
		return { isChecked: e.checked ?? e.defaultChecked ?? !1 };
	},
	render(e, t, n) {
		let r = e.checked === void 0 ? t?.isChecked ?? !1 : e.checked, i = e.size || "md", a = e.variant || "byeok", s = !!e.indeterminate;
		return /* @__PURE__ */ o("label", { className: (0, b.cx)("ash-checkbox-root", `ash-size-${i}`, `ash-variant-${a}`, r && "ash-checkbox-checked", s && "ash-checkbox-indeterminate", e.hasError && "ash-checkbox-error", e.disabled && "ash-checkbox-disabled", e.className) }, /* @__PURE__ */ o("input", {
			type: "checkbox",
			id: e.id,
			name: e.name,
			value: e.value,
			checked: r,
			disabled: e.disabled,
			className: "ash-checkbox-input",
			onChange: (t) => {
				if (e.disabled) return;
				let r = t.target.checked;
				n?.setState && n.setState({ isChecked: r }), e.onChange && e.onChange(r), n?.emit && n.emit("change", { checked: r });
			}
		}), /* @__PURE__ */ o("span", {
			className: "ash-checkbox-box",
			"aria-hidden": "true"
		}, s ? /* @__PURE__ */ o("svg", {
			className: "ash-checkbox-icon",
			viewBox: "0 0 16 16",
			fill: "currentColor"
		}, /* @__PURE__ */ o("rect", {
			x: "3",
			y: "7",
			width: "10",
			height: "2",
			rx: "0.5"
		})) : /* @__PURE__ */ o("svg", {
			className: "ash-checkbox-icon",
			viewBox: "0 0 16 16",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "2",
			"stroke-linecap": "round",
			"stroke-linejoin": "round"
		}, /* @__PURE__ */ o("polyline", { points: "3.5 8.5 6.5 11.5 12.5 4.5" }))), e.label && /* @__PURE__ */ o("span", { className: "ash-checkbox-label" }, e.label));
	}
}, 
// lib/components/checkbox/Checkbox.tsx
ci = t(H), li = (e) => H.render(e, { isChecked: e.checked ?? e.defaultChecked ?? !1 }, {
	element: null,
	props: e,
	state: { isChecked: e.checked ?? e.defaultChecked ?? !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/radio/radio.spec.tsx
U = {
	name: "ash-radio",
	defaultProps: {
		checked: void 0,
		defaultChecked: !1,
		size: "md",
		variant: "byeok",
		disabled: !1,
		hasError: !1,
		className: ""
	},
	observedAttributes: [
		"checked",
		"name",
		"value",
		"size",
		"variant",
		"disabled"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "checked" || e === "disabled" ? t !== "false" : t;
	},
	getInitialState(e) {
		return { isChecked: e.checked ?? e.defaultChecked ?? !1 };
	},
	render(e, t, n) {
		let r = e.checked === void 0 ? t?.isChecked ?? !1 : e.checked, i = e.size || "md", a = e.variant || "byeok";
		return /* @__PURE__ */ o("label", { className: (0, b.cx)("ash-radio-root", `ash-size-${i}`, `ash-variant-${a}`, r && "ash-radio-checked", e.hasError && "ash-radio-error", e.disabled && "ash-radio-disabled", e.className) }, /* @__PURE__ */ o("input", {
			type: "radio",
			id: e.id,
			name: e.name,
			value: e.value,
			checked: r,
			disabled: e.disabled,
			className: "ash-radio-input",
			onChange: (t) => {
				if (e.disabled) return;
				let r = t.target.checked;
				n?.setState && n.setState({ isChecked: r }), e.onChange && e.onChange(r), n?.emit && n.emit("change", { checked: r });
			}
		}), /* @__PURE__ */ o("span", {
			className: "ash-radio-circle",
			"aria-hidden": "true"
		}, /* @__PURE__ */ o("span", { className: "ash-radio-dot" })), e.label && /* @__PURE__ */ o("span", { className: "ash-radio-label" }, e.label));
	}
}, 
// lib/components/radio/Radio.tsx
ui = t(U), di = (e) => U.render(e, { isChecked: e.checked ?? e.defaultChecked ?? !1 }, {
	element: null,
	props: e,
	state: { isChecked: e.checked ?? e.defaultChecked ?? !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/switch/switch.spec.tsx
W = {
	name: "ash-switch",
	defaultProps: {
		checked: void 0,
		defaultChecked: !1,
		size: "md",
		variant: "byeok",
		disabled: !1,
		className: ""
	},
	observedAttributes: [
		"checked",
		"size",
		"variant",
		"disabled",
		"name",
		"value"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "checked" || e === "disabled" ? t !== "false" : t;
	},
	getInitialState(e) {
		return { isChecked: e.checked ?? e.defaultChecked ?? !1 };
	},
	render(e, t, n) {
		let r = e.checked === void 0 ? t?.isChecked ?? !1 : e.checked, i = e.size || "md", a = e.variant || "byeok";
		return /* @__PURE__ */ o("label", { className: (0, b.cx)("ash-switch-root", `ash-size-${i}`, `ash-variant-${a}`, r && "ash-switch-checked", e.disabled && "ash-switch-disabled", e.className) }, /* @__PURE__ */ o("input", {
			type: "checkbox",
			role: "switch",
			id: e.id,
			name: e.name,
			value: e.value,
			checked: r,
			disabled: e.disabled,
			className: "ash-switch-input",
			onChange: (t) => {
				if (e.disabled) return;
				let r = t.target.checked;
				n?.setState && n.setState({ isChecked: r }), e.onChange && e.onChange(r), n?.emit && n.emit("change", { checked: r });
			}
		}), /* @__PURE__ */ o("span", {
			className: "ash-switch-track",
			"aria-hidden": "true"
		}, /* @__PURE__ */ o("span", { className: "ash-switch-thumb" })), e.label && /* @__PURE__ */ o("span", { className: "ash-switch-label" }, e.label));
	}
}, 
// lib/components/switch/Switch.tsx
ea = t(W), ta = (e) => W.render(e, { isChecked: e.checked ?? e.defaultChecked ?? !1 }, {
	element: null,
	props: e,
	state: { isChecked: e.checked ?? e.defaultChecked ?? !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/slider/slider.spec.tsx
G = {
	name: "ash-slider",
	defaultProps: {
		min: 0,
		max: 100,
		step: 1,
		variant: "byeok",
		disabled: !1,
		className: ""
	},
	observedAttributes: [
		"value",
		"min",
		"max",
		"step",
		"variant",
		"disabled"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "value" || e === "min" || e === "max" || e === "step" ? parseFloat(t) : e === "disabled" ? t !== "false" : t;
	},
	getInitialState(e) {
		return { currentValue: e.value ?? e.defaultValue ?? e.min ?? 0 };
	},
	render(e, t, n) {
		let r = e.min ?? 0, i = e.max ?? 100, a = e.step ?? 1, s = e.variant || "byeok", c = e.value === void 0 ? t?.currentValue ?? r : e.value, l = Math.max(0, Math.min(100, (c - r) / (i - r) * 100));
		return /* @__PURE__ */ o("div", { className: (0, b.cx)("ash-slider-root", `ash-variant-${s}`, e.disabled && "ash-slider-disabled", e.className) }, /* @__PURE__ */ o("input", {
			type: "range",
			id: e.id,
			name: e.name,
			min: r,
			max: i,
			step: a,
			value: c,
			disabled: e.disabled,
			className: "ash-slider-input",
			onInput: (t) => {
				let r = t.target, i = parseFloat(r.value);
				n?.setState && n.setState({ currentValue: i }), e.onInput && e.onInput(i), n?.emit && n.emit("input", { value: i });
			},
			onChange: (t) => {
				let r = t.target, i = parseFloat(r.value);
				e.onChange && e.onChange(i), n?.emit && n.emit("change", { value: i });
			}
		}), /* @__PURE__ */ o("div", { className: "ash-slider-track" }, /* @__PURE__ */ o("div", {
			className: "ash-slider-progress",
			style: { width: `${l}%` }
		})), /* @__PURE__ */ o("div", {
			className: "ash-slider-thumb",
			style: { left: `${l}%` }
		}));
	}
}, 
// lib/components/slider/Slider.tsx
na = t(G), ra = (e) => G.render(e, { currentValue: e.value ?? e.defaultValue ?? e.min ?? 0 }, {
	element: null,
	props: e,
	state: { currentValue: e.value ?? e.defaultValue ?? e.min ?? 0 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/textfield/textfield.spec.tsx
K = {
	name: "ash-textfield",
	defaultProps: {
		defaultValue: "",
		placeholder: "",
		size: "md",
		variant: "byeok",
		multiline: !1,
		rows: 3,
		resize: "vertical",
		disabled: !1,
		readOnly: !1,
		error: !1,
		required: !1,
		clearable: !1,
		className: ""
	},
	observedAttributes: [
		"value",
		"placeholder",
		"label",
		"size",
		"variant",
		"disabled",
		"readonly",
		"error",
		"required",
		"clearable",
		"multiline",
		"rows",
		"count",
		"helper-text",
		"error-message"
	],
	parseAttribute(e, t) {
		if (t !== null) return e === "disabled" || e === "readonly" || e === "error" || e === "required" || e === "clearable" || e === "multiline" ? t !== "false" : e === "rows" ? parseInt(t, 10) : t;
	},
	getInitialState(e) {
		return { currentValue: e.value ?? e.defaultValue ?? "" };
	},
	render(e, t, n) {
		let r = !!e.error, i = !!e.disabled, a = !!e.readOnly, s = !!e.multiline, c = e.value === void 0 ? t?.currentValue ?? "" : e.value, l = (t, r) => {
			n.element && r?.stopPropagation(), n?.setState && n.setState({ currentValue: t }, { render: !1 }), e.onInput?.(t), n?.emit && n.emit("input", { value: t });
		}, u = (t, r) => {
			n.element && r?.stopPropagation(), e.onChange?.(t), n?.emit && n.emit("change", { value: t });
		};
		return /* @__PURE__ */ o("div", { className: (0, b.cx)("ash-textfield-root", e.className) }, /* @__PURE__ */ o(ei, {
			label: e.label,
			id: e.id,
			required: e.required,
			helperText: e.helperText,
			errorMessage: e.errorMessage,
			successMessage: e.successMessage,
			hasError: r,
			count: e.count,
			disabled: i
		}, s ? /* @__PURE__ */ o(ai, {
			value: c,
			id: e.id,
			name: e.name,
			ariaLabel: e.label,
			required: e.required,
			placeholder: e.placeholder,
			rows: e.rows,
			size: e.size,
			variant: e.variant,
			resize: e.resize,
			hasError: r,
			disabled: i,
			readOnly: a,
			onInput: l,
			onChange: u
		}) : /* @__PURE__ */ o(ri, {
			value: c,
			id: e.id,
			name: e.name,
			ariaLabel: e.label,
			required: e.required,
			placeholder: e.placeholder,
			size: e.size,
			variant: e.variant,
			prefix: e.prefix,
			suffix: e.suffix,
			clearable: e.clearable,
			hasError: r,
			disabled: i,
			readOnly: a,
			onInput: l,
			onChange: u,
			onClear: () => {
				n?.setState && n.setState({ currentValue: "" }, { render: !1 }), e.onClear?.(), n?.emit && n.emit("clear", {});
			}
		})));
	}
}, 
// lib/components/textfield/TextField.tsx
ia = t(K), aa = (e) => K.render(e, { currentValue: e.value || "" }, {
	element: null,
	props: e,
	state: { currentValue: e.value || "" },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/modal/modal.spec.tsx
q = /* @__PURE__ */ new WeakMap(), oa = {
	name: "ash-modal",
	defaultProps: {
		isOpen: !1,
		isDanger: !1,
		closeOnEsc: !0,
		closeOnOverlayClick: !0,
		className: ""
	},
	initialState: (e) => ({ isOpen: !!e.isOpen }),
	lifecycle: {
		onMount: (e) => {
			let t = e.element;
			return queueMicrotask(() => {
				if (!t.isConnected || !e.props.isOpen) return;
				let n = t.querySelector("[role=\"dialog\"]");
				n && (q.get(t)?.(), q.set(t, f(n, () => {
					e.emit("close", { reason: "escape" }), e.props.onClose?.();
				}, () => e.props.closeOnEsc !== !1)));
			}), () => {
				q.get(t)?.(), q.delete(t);
			};
		},
		onUpdate: (e, t, n) => {
			let r = n.element;
			q.get(r)?.(), q.delete(r), t.isOpen && (queueMicrotask(() => {
				if (!r.isConnected || !n.props.isOpen) return;
				let e = r.querySelector("[role=\"dialog\"]");
				e && !q.has(r) && q.set(r, f(e, () => {
					n.emit("close", { reason: "escape" }), n.props.onClose?.();
				}, () => n.props.closeOnEsc !== !1));
			}), e.isOpen || n.emit("open"));
		}
	},
	render: (e, t, n) => {
		if (!e.isOpen) return null;
		let r = (t) => {
			e.closeOnOverlayClick !== !1 && (t.stopPropagation(), n.emit("close", { reason: "backdrop" }), e.onClose?.());
		}, i = (t) => {
			t.stopPropagation(), n.emit("close", { reason: "button" }), e.onClose?.();
		}, a = (0, b.cx)(["ash-modal-container", e.isDanger ? "ash-modal-danger" : ""]);
		return /* @__PURE__ */ o("div", { className: (0, b.cx)(["ash-modal-root", e.className || ""]) }, /* @__PURE__ */ o("div", {
			className: "ash-modal-backdrop",
			onClick: r
		}), /* @__PURE__ */ o("div", {
			className: a,
			role: "dialog",
			"aria-modal": "true",
			"aria-label": e.ariaLabel || e.title || "Dialog",
			tabIndex: -1
		}, e.title && /* @__PURE__ */ o("div", { className: "ash-modal-header" }, /* @__PURE__ */ o("h2", { className: "ash-modal-title" }, e.title), (n.element || e.onClose) && /* @__PURE__ */ o("button", {
			type: "button",
			className: "ash-modal-close-btn",
			onClick: i,
			"aria-label": "Close modal"
		}, "✕")), /* @__PURE__ */ o("div", { className: "ash-modal-body" }, e.children), e.footer && /* @__PURE__ */ o("div", { className: "ash-modal-footer" }, e.footer)));
	}
}, 
// lib/components/modal/Modal.tsx
sa = t(oa), ca = (e) => oa.render(e, { isOpen: !!e.isOpen }, {
	element: null,
	props: e,
	state: { isOpen: !!e.isOpen },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/popover/popover.spec.tsx
la = {
	name: "ash-popover",
	defaultProps: {
		position: "bottom",
		variant: "earth",
		isOpen: !1,
		className: ""
	},
	initialState: (e) => ({ isOpen: !!e.isOpen }),
	lifecycle: {
		onMount: (e) => {
			e.emit("popover-mounted");
		},
		onUpdate: (e, t, n) => {
			e.isOpen !== t.isOpen && (n.setState({ isOpen: !!t.isOpen }), n.emit(t.isOpen ? "open" : "close"));
		}
	},
	render: (e, t, n) => {
		let r = t?.isOpen ?? e.isOpen ?? !1;
		return /* @__PURE__ */ o("div", { className: (0, b.cx)([
			"ash-popover-wrapper",
			`ash-position-${e.position || "bottom"}`,
			`ash-variant-${e.variant || "earth"}`,
			r ? "ash-open" : "",
			e.className || ""
		]) }, /* @__PURE__ */ o("div", { className: "ash-popover-trigger" }, e.trigger), /* @__PURE__ */ o("div", {
			className: "ash-popover-content",
			role: "dialog"
		}, /* @__PURE__ */ o(se, {
			void: "medium",
			pressure: "fine",
			bleed: !0,
			className: "ash-popover-inner"
		}, e.children)));
	}
}, 
// lib/components/popover/Popover.tsx
ua = t(la), da = (e) => la.render(e, { isOpen: !!e.isOpen }, {
	element: null,
	props: e,
	state: { isOpen: !!e.isOpen },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/tooltip/tooltip.spec.tsx
eo = {
	name: "ash-tooltip",
	defaultProps: {
		position: "top",
		variant: "water",
		className: ""
	},
	initialState: () => ({ isVisible: !1 }),
	lifecycle: {
		onMount: (e) => {
			e.emit("tooltip-ready");
		},
		onUpdate: (e, t, n) => {
			e.position !== t.position && n.emit("position-change", { position: t.position }), e.variant !== t.variant && n.emit("variant-change", { variant: t.variant });
		}
	},
	render: (e, t, n) => {
		let r = e.position || "top", i = e.variant || "water";
		return /* @__PURE__ */ o("div", {
			className: (0, b.cx)([
				"ash-tooltip-container",
				`ash-position-${r}`,
				`ash-variant-${i}`,
				e.className || ""
			]),
			tabIndex: 0
		}, e.children, /* @__PURE__ */ o("div", {
			className: "ash-tooltip-content",
			role: "tooltip"
		}, /* @__PURE__ */ o("span", { className: "ash-tooltip-text" }, e.content), /* @__PURE__ */ o("div", {
			className: "ash-tooltip-arrow",
			"aria-hidden": "true"
		})));
	}
}, 
// lib/components/tooltip/Tooltip.tsx
to = t(eo), no = (e) => eo.render(e, { isVisible: !1 }, {
	element: null,
	props: e,
	state: { isVisible: !1 },
	setState: () => {},
	emit: () => {}
}), 
// lib/components/navigation/navigation.spec.tsx
ro = {
	name: "ash-navigation",
	defaultProps: { className: "" },
	lifecycle: { onMount: (e) => {
		e.emit("navigation-mounted");
	} },
	render: (e, t, n) => /* @__PURE__ */ o("nav", { className: (0, b.cx)(["ash-navigation", e.className || ""]) }, /* @__PURE__ */ o("div", { className: "ash-nav-inner" }, e.children))
}, io = {
	name: "ash-nav-item",
	defaultProps: { active: !1 },
	lifecycle: {
		onMount: (e) => {
			e.props.active && e.emit("active-change", { active: !0 });
		},
		onUpdate: (e, t, n) => {
			e.active !== t.active && n.emit("active-change", { active: t.active });
		}
	},
	render: (e, t, n) => /* @__PURE__ */ o("button", {
		type: "button",
		className: (0, b.cx)(["ash-nav-item", e.active ? "ash-active" : ""]),
		onClick: () => {
			n.emit("select", { label: e.label }), e.onClick?.();
		}
	}, e.icon && /* @__PURE__ */ o("span", { className: "ash-nav-icon" }, e.icon), /* @__PURE__ */ o("span", { className: "ash-nav-label" }, e.label), /* @__PURE__ */ o("div", { className: "ash-nav-ink-line" }))
}, 
// lib/components/navigation/Navigation.tsx
ao = t(ro), oo = (e) => ro.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
}), 
// lib/components/navigation/NavigationItem.tsx
so = t(io), co = (e) => io.render(e, {}, {
	element: null,
	props: e,
	state: {},
	setState: () => {},
	emit: () => {}
});
// lib/components/data-table/model.ts
function J(e, t) {
	return Object.hasOwn(e.cells, t) ? e.cells[t] : void 0;
}
var lo = (e) => String(e ?? "").normalize("NFC").toLowerCase(), uo = new Intl.Collator(void 0, {
	numeric: !0,
	sensitivity: "accent"
}), es = {
	name: "ash-data-table",
	defaultProps: {
		caption: "Data",
		columns: [],
		rows: [],
		filterLabel: "Filter rows",
		selectionLabel: "Select",
		loading: !1,
		loadingText: "Loading…",
		emptyText: "No rows",
		noResultsText: "No matching rows"
	},
	render(e, t, n) {
		let { columns: r, rows: i, caption: a, sort: s = null, selectedKeys: c, loading: l } = e, u = c !== void 0, d = new Set(c ?? []), f = l ? [] : function(e, t, n, r) {
			let i = lo(n), a = t.filter((e) => e.filterable !== !1), o = i ? e.filter((e) => a.some((t) => lo(J(e, t.key)).includes(i))) : e;
			return !r || !t.some((e) => e.key === r.key && e.sortable) ? o : [...o].sort((e, t) => {
				let n = J(e, r.key), i = J(t, r.key);
				if (n == null || i == null) return Number(n == null) - Number(i == null);
				let a = typeof n == "number" && typeof i == "number" ? n - i : typeof n == "number" ? -1 : typeof i == "number" ? 1 : uo.compare(String(n), String(i));
				return r.direction === "ascending" ? a : -a;
			});
		}(i, r, e.filter ?? "", s), p = l ? e.loadingText : i.length ? e.noResultsText : e.emptyText, m;
		if (e.filter !== void 0) {
			let t = /* @__PURE__ */ o("input", {
				type: "search",
				value: e.filter
			});
			t.addEventListener("input", (e) => {
				n.emit("filter-change", t.value), e.isComposing || queueMicrotask(() => {
					t.isConnected && t.value !== n.props.filter && (t.value = n.props.filter ?? "");
				});
			}), m = /* @__PURE__ */ o("label", null, e.filterLabel, t);
		}
		let h = r.map((e) => {
			let t = e.sortable && s?.key === e.key ? s.direction : void 0, r = t === "ascending" ? "↑" : t === "descending" ? "↓" : "↕";
			return /* @__PURE__ */ o("th", {
				scope: "col",
				"aria-sort": t,
				"data-align": e.align
			}, e.sortable ? /* @__PURE__ */ o("button", {
				type: "button",
				"data-focus": "sort:" + e.key,
				onClick: () => n.emit("sort-change", function(e, t) {
					return {
						key: t,
						direction: e?.key === t && e.direction === "ascending" ? "descending" : "ascending"
					};
				}(s, e.key))
			}, e.label, " ", /* @__PURE__ */ o("span", { "aria-hidden": "true" }, r)) : e.label);
		}), g = f.map((t) => {
			let i = u && d.has(t.key);
			return /* @__PURE__ */ o("tr", {
				"data-key": t.key,
				"data-selected": i ? "true" : void 0
			}, u && /* @__PURE__ */ o("td", null, /* @__PURE__ */ o("input", {
				type: "checkbox",
				checked: i,
				"data-focus": "row:" + t.key,
				"aria-label": t.selectionLabel ?? e.selectionLabel + " " + t.key,
				onChange: (e) => {
					e.currentTarget.checked = i, n.emit("selection-change", function(e, t) {
						let n = new Set(e);
						return n.delete(t) || n.add(t), [...n];
					}(c, t.key));
				}
			})), r.map((e) => /* @__PURE__ */ o("td", { "data-align": e.align }, String(J(t, e.key) ?? ""))));
		}), _ = /* @__PURE__ */ o("div", {
			role: "region",
			"aria-label": a,
			tabIndex: 0
		}, /* @__PURE__ */ o("table", { "aria-busy": String(!!l) }, /* @__PURE__ */ o("caption", null, a), /* @__PURE__ */ o("thead", null, /* @__PURE__ */ o("tr", null, u && /* @__PURE__ */ o("th", { scope: "col" }, e.selectionLabel), h)), /* @__PURE__ */ o("tbody", null, g.length ? g : /* @__PURE__ */ o("tr", null, /* @__PURE__ */ o("td", { colSpan: Math.max(1, r.length + Number(u)) }, /* @__PURE__ */ o("span", { role: "status" }, p))))));
		return (
		// lib/components/data-table/data-table.spec.tsx
		function(e, t) {
			let n = e.querySelector("[role=\"region\"]");
			if (!n) return;
			let r = n.scrollLeft, i = e.ownerDocument.activeElement, a = i instanceof HTMLElement && n.contains(i) ? i.dataset.focus : void 0;
			queueMicrotask(() => {
				if (!t.isConnected || (t.scrollLeft = r, !a && i !== n)) return;
				let o = e.ownerDocument.activeElement;
				if (o !== e.ownerDocument.body && !e.contains(o)) return;
				let s = a && Array.from(t.querySelectorAll("[data-focus]")).find((e) => e.dataset.focus === a);
				if ((s || t).focus({ preventScroll: !0 }), s) {
					let e = t.getBoundingClientRect(), n = s.getBoundingClientRect();
					n.left < e.left ? t.scrollLeft += n.left - e.left : n.right > e.right && (t.scrollLeft += n.right - e.right);
				}
			});
		})(n.element, _), /* @__PURE__ */ o("div", { className: "ash-data-table" }, m, _);
	}
}, 
// lib/components/data-table/DataTable.tsx
ts = t(es), ns = (e) => {
	let t = document.createElement(es.name);
	return t.setProps(e), t;
}, Y = (e) => typeof e == "string" && e.trim().length > 0, 
// lib/components/data-chart/data-chart.spec.tsx
rs = {
	caption: "",
	points: [],
	unit: "",
	categoryLabel: "Category",
	valueLabel: "Value",
	missingText: "No measurement",
	emptyText: "No data",
	invalidText: "Invalid chart data"
}, is = {
	name: "ash-data-chart",
	defaultProps: rs,
	render(e) {
		let { caption: t, points: n, locale: r, unit: i = "" } = e, a = (t) => Y(e[t]) ? e[t] : rs[t], s = function(e, t) {
			let n = { status: "invalid" };
			if (!Array.isArray(e) || e.length > 64) return n;
			let r = /* @__PURE__ */ new Set(), i = 0, a = 0;
			for (let t of e) {
				if (!Y(t?.key) || r.has(t.key) || !Y(t.label)) return n;
				if (r.add(t.key), t.value !== null) {
					if (!Number.isFinite(t.value)) return n;
					i = Math.min(i, t.value), a = Math.max(a, t.value);
				}
			}
			let o = Math.max(-i, a), s = i < 0 && a > 0, c = s ? 50 : i < 0 ? 100 : 0, l = o / 2, u = l * 2 === o ? [i < 0 ? -l : l] : [], d = s ? [
				-o,
				0,
				o
			] : o ? [
				i,
				...u,
				a
			] : [0], f, p;
			try {
				if (t !== void 0 && typeof t != "string") return n;
				let e = { maximumSignificantDigits: 17 };
				f = new Intl.NumberFormat(t, e), p = new Intl.NumberFormat(t, {
					...e,
					notation: "scientific"
				});
			} catch {
				return n;
			}
			function m(e) {
				let t = Math.abs(e);
				return (t >= 1e9 || t > 0 && t < 1e-4 ? p : f).format(e || 0);
			}
			return e.length ? {
				status: "ready",
				zero: c,
				ticks: e.some((e) => e.value !== null) ? d.map(m) : [],
				rows: e.map(({ key: e, label: t, value: n }) => {
					let r = n && o ? Math.abs(n) / o * (s ? 50 : 100) : 0, i = n !== null && n < 0;
					return {
						key: e,
						label: t,
						negative: i,
						width: r,
						start: i ? c - r : c,
						text: n === null ? null : m(n)
					};
				})
			} : { status: "empty" };
		}(n, r);
		if (!Y(t) || typeof i != "string" || s.status !== "ready") {
			let e = Y(t) && typeof i == "string" && s.status === "empty";
			return /* @__PURE__ */ o("div", {
				className: "ash-data-chart",
				role: "status"
			}, Y(t) && /* @__PURE__ */ o("strong", null, t), /* @__PURE__ */ o("div", null, a(e ? "emptyText" : "invalidText")));
		}
		let c = i.trim() ? `${a("valueLabel")} (${i.trim()})` : a("valueLabel");
		return /* @__PURE__ */ o("figure", { className: "ash-data-chart" }, /* @__PURE__ */ o("figcaption", null, t), /* @__PURE__ */ o("div", { "aria-hidden": "true" }, /* @__PURE__ */ o("div", { className: "chart-heading" }, c), s.ticks.length > 0 && /* @__PURE__ */ o("div", {
			className: "chart-axis",
			dir: "ltr"
		}, s.ticks.map((e) => /* @__PURE__ */ o("span", null, e))), s.rows.map((e) => /* @__PURE__ */ o("div", {
			className: "chart-row",
			"data-key": e.key
		}, /* @__PURE__ */ o("div", { className: "chart-label" }, /* @__PURE__ */ o("span", null, e.label), /* @__PURE__ */ o("strong", null, e.text ?? a("missingText"))), e.text !== null && /* @__PURE__ */ o("div", {
			className: "chart-track",
			dir: "ltr"
		}, e.width > 0 && /* @__PURE__ */ o("span", {
			className: e.negative ? "chart-bar negative" : "chart-bar",
			style: {
				left: e.start + "%",
				width: e.width + "%"
			}
		}), s.ticks.length === 3 && /* @__PURE__ */ o("span", { className: "chart-mid" }), /* @__PURE__ */ o("span", {
			className: "chart-zero",
			style: { left: s.zero + "%" }
		}))))), /* @__PURE__ */ o("table", null, /* @__PURE__ */ o("caption", null, t), /* @__PURE__ */ o("thead", null, /* @__PURE__ */ o("tr", null, /* @__PURE__ */ o("th", { scope: "col" }, a("categoryLabel")), /* @__PURE__ */ o("th", { scope: "col" }, c))), /* @__PURE__ */ o("tbody", null, s.rows.map((e) => /* @__PURE__ */ o("tr", { "data-key": e.key }, /* @__PURE__ */ o("th", { scope: "row" }, e.label), /* @__PURE__ */ o("td", null, e.text ?? a("missingText")))))));
	}
}, 
// lib/components/data-chart/DataChart.tsx
as = t(is), os = (e) => {
	let t = document.createElement(is.name);
	return t.setProps(e), t;
}, X = (e) => typeof e == "string" && e.trim().length > 0;
function ss(e) {
	if (!Array.isArray(e) || e.length > 32) return !1;
	let t = /* @__PURE__ */ new Set(), n = /* @__PURE__ */ new Set();
	for (let r of e) {
		if (!r || typeof r != "object" || Array.isArray(r) || !X(r.key) || !X(r.label)) return !1;
		let e = r.key.trim(), i = r.label.trim().replace(/\s+/gu, " ").normalize();
		if (t.has(e) || n.has(i)) return !1;
		t.add(e), n.add(i);
	}
	return !0;
}
// lib/components/data-heatmap/data-heatmap.spec.tsx
var cs = {
	caption: "",
	rows: [],
	columns: [],
	values: [],
	rowLabel: "Row",
	scaleLabel: "Value (x), low to high",
	missingText: "Missing",
	emptyText: "No data",
	invalidText: "Invalid heatmap data"
}, ls = {
	name: "ash-data-heatmap",
	defaultProps: cs,
	render(e) {
		let { caption: t, rows: n, columns: r, values: i } = e, a = (t) => X(e[t]) ? e[t] : cs[t], s = function(e, t, n) {
			let r = { status: "invalid" };
			if (!ss(e) || !ss(t) || !Array.isArray(n) || n.length !== e.length || !t.length && e.length) return r;
			if (!e.length) return { status: "empty" };
			let i = 1e400, a = -1e400;
			for (let e of n) {
				if (!Array.isArray(e) || e.length !== t.length) return r;
				for (let t of e) if (t !== null) {
					if (!Number.isFinite(t)) return r;
					i = Math.min(i, t), a = Math.max(a, t);
				}
			}
			let o = i === 1e400 ? [] : i === a ? [i] : [i, ...function(e, t) {
				let n = (e) => {
					let [t = "", n = "0"] = String(e).split("e");
					return {
						digits: BigInt(t.replace(".", "")),
						power: Number(n) - (t.split(".")[1]?.length ?? 0)
					};
				}, r = n(e), i = n(t), a = Math.min(r.power, i.power), o = (e) => e.digits * 10n ** BigInt(e.power - a), s = o(r), c = o(i) - s, l = [];
				for (let n = 1n; n < 5n; n++) {
					let r = Number(`${s * 10n + c * 2n * n}e${a - 1}`);
					r > e && r < t && !l.includes(r) && l.push(r);
				}
				return l;
			}(i, a)];
			i < a && o.length === 1 && o.push(a);
			let s = o.map((e, t) => {
				let n = o[t + 1];
				return {
					level: o.length === 1 ? 3 : 1 + Math.round(t * 4 / (o.length - 1)),
					range: e === a ? `x = ${e}` : `${e} ≤ x ${n === void 0 ? "≤" : "<"} ${n ?? a}`
				};
			});
			return {
				status: "ready",
				bands: s,
				cells: n.map((e) => e.map((e) => e === null ? null : {
					text: String(e),
					level: s[o.findLastIndex((t) => t <= e)].level
				}))
			};
		}(n, r, i);
		return !X(t) || s.status !== "ready" ? /* @__PURE__ */ o("div", {
			className: "ash-data-heatmap",
			role: "status"
		}, X(t) && /* @__PURE__ */ o("strong", null, t), /* @__PURE__ */ o("div", null, a(X(t) && s.status === "empty" ? "emptyText" : "invalidText"))) : /* @__PURE__ */ o("div", { className: "ash-data-heatmap" }, /* @__PURE__ */ o("div", {
			className: "heatmap-caption",
			"aria-hidden": "true"
		}, t), s.bands.length > 0 && /* @__PURE__ */ o("div", { className: "heatmap-scale" }, /* @__PURE__ */ o("strong", null, a("scaleLabel")), s.bands.map((e) => /* @__PURE__ */ o("span", {
			"data-level": String(e.level),
			dir: "ltr"
		}, e.range))), /* @__PURE__ */ o("div", {
			className: "heatmap-scroll",
			role: "region",
			"aria-label": t,
			tabIndex: 0
		}, /* @__PURE__ */ o("table", null, /* @__PURE__ */ o("caption", null, t), /* @__PURE__ */ o("thead", null, /* @__PURE__ */ o("tr", null, /* @__PURE__ */ o("th", { scope: "col" }, a("rowLabel")), r.map((e) => /* @__PURE__ */ o("th", {
			scope: "col",
			"data-key": e.key
		}, e.label)))), /* @__PURE__ */ o("tbody", null, n.map((e, t) => /* @__PURE__ */ o("tr", { "data-key": e.key }, /* @__PURE__ */ o("th", { scope: "row" }, e.label), s.cells[t].map((e, t) => e === null ? /* @__PURE__ */ o("td", { "data-key": r[t].key }, /* @__PURE__ */ o("em", null, a("missingText"))) : /* @__PURE__ */ o("td", {
			"data-key": r[t].key,
			"data-level": String(e.level),
			dir: "ltr"
		}, e.text))))))));
	}
}, 
// lib/components/data-heatmap/DataHeatmap.tsx
us = t(ls), ds = (e) => {
	let t = document.createElement(ls.name);
	return t.setProps(e), t;
}, 
// lib/components/tree-view/model.ts
Z = (e) => typeof e == "string" && !!e.trim();
function ec(e, t, n) {
	let r = e.enabled.get(t);
	if (!r) return;
	let i = Array.from(e.enabled.values()), a = i.indexOf(r);
	switch (n) {
		case "Home": return { focus: i[0] };
		case "End": return { focus: i[i.length - 1] };
		case "ArrowDown": return { focus: i[a + 1] };
		case "ArrowUp": return { focus: i[a - 1] };
		case "ArrowRight": return r.branch ? r.open ? { focus: i.find((e) => e.parent === r) } : { expand: [...e.expanded, t] } : {};
		case "ArrowLeft": {
			if (r.open) return { expand: [...e.expanded].filter((e) => e !== t) };
			let n = r.parent;
			for (; n?.node.disabled;) n = n.parent;
			return { focus: n };
		}
		case "Enter":
		case " ": return { select: t };
	}
}
// lib/components/tree-view/tree-view.spec.tsx
function tc(e, t) {
	return typeof e == "string" && e.trim() ? e : t;
}
var Q = {
	name: "ash-tree-view",
	defaultProps: {
		label: "Tree",
		nodes: [],
		expandedKeys: [],
		selectedKey: null,
		emptyText: "No items",
		invalidText: "Invalid tree data"
	},
	lifecycle: { onUpdate(e, t, n) {
		let r = n.element, i = r.ownerDocument.activeElement;
		i && r.contains(i) && i.matches("[role=\"treeitem\"]") && (i.removeAttribute("tabindex"), n.setState({ restoring: !0 }, { render: !1 }));
	} },
	render(e, t, n) {
		let r = document.createElement("div");
		r.className = "ash-tree-view";
		let i = function(e, t, n) {
			if (!Array.isArray(t) || t.length > 5e3 || n !== null && !Z(n)) return null;
			let r = /* @__PURE__ */ new Set();
			for (let e of t) {
				if (!Z(e)) return null;
				r.add(e);
			}
			let i = /* @__PURE__ */ new Set(), a = /* @__PURE__ */ new Set(), o = [], s = /* @__PURE__ */ new Map();
			function c(e, t, n, l) {
				if (!Array.isArray(e) || t > 32 || e.length > 5e3 - i.size) return !1;
				for (let u of e) {
					if (!u || typeof u != "object" || Array.isArray(u) || i.has(u) || i.size >= 5e3 || !Z(u.id) || a.has(u.id) || !Z(u.label) || u.disabled !== void 0 && typeof u.disabled != "boolean" || u.children !== void 0 && !Array.isArray(u.children)) return !1;
					i.add(u), a.add(u.id);
					let e = !!u.children?.length, d = {
						node: u,
						parent: l,
						branch: e,
						open: e && r.has(u.id)
					};
					if (n && (o.push(d), u.disabled || s.set(u.id, d)), e && !c(u.children, t + 1, n && d.open, d)) return !1;
				}
				return !0;
			}
			return c(e, 1, !0) ? {
				visible: o,
				enabled: s,
				expanded: r,
				selectedKey: n
			} : null;
		}(e.nodes, e.expandedKeys, e.selectedKey);
		if (!i?.visible.length) return r.setAttribute("role", "status"), r.textContent = i ? tc(e.emptyText, "No items") : tc(e.invalidText, "Invalid tree data"), n.setState({
			current: void 0,
			restoring: !1
		}, { render: !1 }), r;
		r.setAttribute("role", "tree"), r.setAttribute("aria-label", tc(e.label, "Tree"));
		let a = /* @__PURE__ */ new Map(), o = /* @__PURE__ */ new Map(), s = function(e, t) {
			for (let n = t; n; n = n.parent) {
				let t = e.enabled.get(n.node.id);
				if (t) return t;
			}
			return e.enabled.get(e.selectedKey ?? "") ?? e.enabled.values().next().value;
		}(i, t.current);
		n.setState({ current: s }, { render: !1 });
		function c(e) {
			s && (a.get(s.node.id).tabIndex = -1), s = e, a.get(e.node.id).tabIndex = 0, n.setState({
				current: e,
				restoring: !1
			}, { render: !1 });
		}
		for (let t of i.visible) {
			let { node: l, branch: u, open: d, parent: f } = t, p = document.createElement("div");
			a.set(l.id, p), p.setAttribute("role", "treeitem"), p.setAttribute("aria-label", l.label), p.setAttribute("aria-selected", String(l.id === e.selectedKey)), p.setAttribute("aria-disabled", String(!!l.disabled)), u && p.setAttribute("aria-expanded", String(d));
			let m = document.createElement("div");
			m.className = "ash-tree-row";
			let h = document.createElement("span");
			if (h.setAttribute("aria-hidden", "true"), h.textContent = u ? d ? "▾" : "▸" : "", m.append(h, l.label), p.append(m), d) {
				let e = document.createElement("div");
				e.setAttribute("role", "group"), o.set(t, e), p.append(e);
			}
			if ((f ? o.get(f) : r).append(p), m.addEventListener("mousedown", (e) => {
				e.button === 0 && e.preventDefault();
			}), l.disabled) continue;
			p.tabIndex = t === s ? 0 : -1, p.addEventListener("focus", () => c(t));
			let g = (e, t) => {
				let r = ec(i, l.id, e);
				r && (t.preventDefault(), r.focus && a.get(r.focus.node.id).focus(), r.expand && n.emit("expand-change", r.expand), r.select && n.emit("selection-change", r.select));
			};
			p.addEventListener("keydown", (e) => {
				e.target !== p || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || g(e.key, e);
			}), p.addEventListener("click", (e) => {
				(e.target === p || e.target === m || e.target === h) && (p.focus(), p.isConnected && g(u && e.target === h ? d ? "ArrowLeft" : "ArrowRight" : "Enter", e));
			});
		}
		return t.restoring && queueMicrotask(() => {
			r.isConnected && n.state.restoring && (n.setState({ restoring: !1 }, { render: !1 }), s && r.ownerDocument.activeElement === r.ownerDocument.body && a.get(s.node.id).focus({ preventScroll: !0 }));
		}), r;
	}
}, 
// lib/components/tree-view/TreeView.tsx
nc = t(Q), rc = (e) => {
	let t = document.createElement(Q.name);
	return t.setProps(e), t;
}, 
// lib/components/notification-list/model.ts
$ = (e) => typeof e == "string" && !!e.trim(), 
// lib/components/notification-list/notification-list.spec.tsx
ic = {
	all: "All",
	unread: "Unread",
	read: "Read",
	markRead: "Mark as read",
	markUnread: "Mark as unread",
	dismiss: "Dismiss",
	empty: "No notifications",
	emptyUnread: "No unread notifications",
	invalid: "Invalid notification data"
};
function ac(e, t) {
	return typeof e == "string" && e.trim() ? e : t;
}
var oc = {
	name: "ash-notification-list",
	defaultProps: {
		label: "Notifications",
		items: [],
		filter: "all"
	},
	lifecycle: { onUpdate(e, t, n) {
		let r = n.element, i = r.ownerDocument.activeElement;
		if (!(i instanceof HTMLButtonElement) || !r.contains(i) || !i.dataset.control) return;
		let a = Array.from(r.querySelectorAll("li[data-id]"), (e) => e.dataset.id), o = i.closest("li[data-id]")?.getAttribute("data-id") ?? void 0;
		n.setState({ pending: {
			order: a,
			id: o,
			control: i.dataset.control
		} }, { render: !1 }), i.blur();
	} },
	render(e, t, n) {
		let r = { ...ic };
		for (let t of Object.keys(ic)) r[t] = ac(e.labels?.[t], ic[t]);
		let i = document.createElement("div");
		i.className = "ash-notification-list";
		let a = function(e, t) {
			if (!Array.isArray(e) || t !== "all" && t !== "unread") return null;
			let n = /* @__PURE__ */ new Set(), r = [], i = 0;
			for (let a of e) {
				if (!a || !$(a.id) || n.has(a.id) || !$(a.title) || typeof a.read != "boolean" || [
					a.body,
					a.time,
					a.category
				].some((e) => e !== void 0 && typeof e != "string") || a.dismissible !== void 0 && typeof a.dismissible != "boolean" || a.action !== void 0 && (!$(a.action?.id) || !$(a.action?.label))) return null;
				n.add(a.id), a.read || i++, a.read && t !== "all" || r.push(a);
			}
			return {
				visible: r,
				unread: i
			};
		}(e.items, e.filter);
		if (!a) return i.textContent = r.invalid, n.setState({ pending: void 0 }, { render: !1 }), i;
		function o(e, t, r, i, a) {
			let o = document.createElement("button");
			return o.type = "button", o.dataset.control = e, o.textContent = t, a && o.setAttribute("aria-label", t + " · " + a), o.addEventListener("click", () => n.emit(r, i)), o;
		}
		let s = ac(e.label, "Notifications"), c = document.createElement("div");
		c.className = "ash-notification-controls", c.setAttribute("role", "group"), c.setAttribute("aria-label", s);
		let l = document.createElement("strong");
		l.textContent = r.unread + " · " + a.unread, c.append(l);
		let u = /* @__PURE__ */ new Map();
		for (let t of ["all", "unread"]) {
			let n = o(t, r[t], "filter-change", t);
			n.setAttribute("aria-pressed", String(e.filter === t)), u.set(t, n), c.append(n);
		}
		i.append(c);
		let d = document.createElement("ul");
		if (d.setAttribute("aria-label", s), d.setAttribute("role", "list"), i.append(d), !a.visible.length) {
			let t = document.createElement("p");
			t.textContent = e.filter === "all" ? r.empty : r.emptyUnread, i.append(t);
		}
		let f = t.pending, p = f?.id && function(e, t, n) {
			let r = new Set(t);
			if (r.has(n)) return n;
			let i = e.indexOf(n);
			return e.slice(i + 1).find((e) => r.has(e)) ?? e.slice(0, i).reverse().find((e) => r.has(e)) ?? t[0];
		}(f.order, a.visible.map((e) => e.id), f.id), m = u.get(f?.control ?? "") ?? u.get(e.filter);
		for (let { id: e, title: t, body: n, category: i, time: s, read: c, action: l, dismissible: u } of a.visible) {
			let a = document.createElement("li");
			a.dataset.id = e;
			let h = document.createElement("div");
			h.textContent = [
				c ? r.read : r.unread,
				i,
				s
			].filter(Boolean).join(" · ");
			let g = document.createElement(c ? "span" : "strong");
			if (g.textContent = t, a.append(h, g), n) {
				let e = document.createElement("p");
				e.textContent = n, a.append(e);
			}
			let _ = document.createElement("div");
			_.className = "ash-notification-controls";
			let v = o("toggle", c ? r.markUnread : r.markRead, "read-change", {
				id: e,
				read: !c
			}, t), y = [v];
			l && y.push(o("action", l.label, "action", {
				id: e,
				actionId: l.id
			}, t)), u && y.push(o("dismiss", r.dismiss, "dismiss", e, t)), _.append(...y), a.append(_), d.append(a), e === p && (m = y.find((e) => e.dataset.control === f?.control) ?? v);
		}
		return f && queueMicrotask(() => {
			i.isConnected && n.state.pending === f && (n.setState({ pending: void 0 }, { render: !1 }), i.ownerDocument.activeElement === i.ownerDocument.body && m.focus());
		}), i;
	}
}, 
// lib/components/notification-list/NotificationList.tsx
sc = t(oc), cc = (e) => {
	let t = document.createElement(oc.name);
	return t.setProps(e), t;
}, 
// lib/components/multi-select/model.ts
lc = (e) => typeof e == "string" && !!e.trim(), 
// lib/components/multi-select/multi-select.spec.tsx
uc = 0, dc = {
	name: "ash-multi-select",
	defaultProps: {
		label: "Select options",
		options: [],
		selectedValues: [],
		disabled: !1,
		placeholder: ""
	},
	render(e, t, n) {
		let r = t.view ?? function(e) {
			let t = "ash-multi-select-" + ++uc, n = document.createElement("div");
			n.className = "ash-multi-select";
			let r = document.createElement("label"), i = document.createElement("div");
			i.className = "ash-multi-chips";
			let a = document.createElement("input");
			a.id = t, r.htmlFor = t, r.id = t + "-label", a.autocomplete = "off", a.setAttribute("role", "combobox"), a.setAttribute("aria-autocomplete", "list");
			let o = document.createElement("div");
			o.id = t + "-list", o.setAttribute("role", "listbox"), o.setAttribute("aria-labelledby", r.id), o.setAttribute("aria-multiselectable", "true"), a.setAttribute("aria-controls", o.id);
			let s = document.createElement("div");
			s.setAttribute("role", "status"), n.append(r, i, a, o, s);
			let c = "", l = !1, u = !1, d, f = /* @__PURE__ */ new Map(), p = [], m = null;
			function h(t) {
				if (e.props.disabled || l) return;
				let n = m?.toggle(t);
				n && e.emit("selection-change", n);
			}
			function g(e = 0) {
				o.querySelector("[data-active]")?.removeAttribute("data-active"), d = u ? L(p, d, e)?.value : void 0;
				let t = d === void 0 ? void 0 : f.get(d);
				if (!t) {
					a.removeAttribute("aria-activedescendant");
					return;
				}
				t.dataset.active = "", a.setAttribute("aria-activedescendant", t.id);
				let n = o.getBoundingClientRect(), r = t.getBoundingClientRect();
				r.top < n.top ? o.scrollTop += r.top - n.top : r.bottom > n.bottom && (o.scrollTop += r.bottom - n.bottom);
			}
			function _() {
				let { options: n, filter: r, labels: i } = e.props;
				if (u &&= !a.disabled, a.setAttribute("aria-expanded", String(u)), o.hidden = !u, o.replaceChildren(), f.clear(), p = [], s.textContent = m ? "" : i?.invalid ?? "Invalid selection data", u) {
					let e = sr(n, c, r);
					p = e.enabled, e.groups.size || (s.textContent = i?.empty ?? "No matches");
					let a = 0;
					for (let [n, r] of e.groups) {
						let e = o;
						if (n) {
							e = document.createElement("div"), e.setAttribute("role", "group"), e.setAttribute("aria-label", n);
							let t = document.createElement("strong");
							t.textContent = n, t.setAttribute("aria-hidden", "true"), e.append(t), o.append(e);
						}
						for (let n of r) {
							let r = document.createElement("div");
							r.id = t + "-option-" + a++, r.setAttribute("role", "option"), r.setAttribute("aria-selected", String(m.selected.has(n.value))), r.setAttribute("aria-label", n.label), r.textContent = n.label, n.disabled ? (r.setAttribute("aria-disabled", "true"), r.append(" · " + (i?.unavailable ?? "Unavailable"))) : r.onclick = () => {
								d = n.value, g(), h(n.value);
							}, f.set(n.value, r), e.append(r);
						}
					}
				}
				g();
			}
			function v() {
				!u && !a.disabled && (u = !0, _());
			}
			function y() {
				l || a.disabled || c === a.value || (c = a.value, d = void 0, u = a.matches(":focus"), _(), e.emit("query-change", c));
			}
			return o.onmousedown = (e) => e.preventDefault(), a.onfocus = a.onclick = v, a.onblur = () => {
				u = !1, _();
			}, a.addEventListener("compositionstart", () => {
				l = !0;
			}), a.addEventListener("compositionend", () => {
				l = !1, y();
			}), a.oninput = (e) => {
				e.isComposing || y();
			}, a.onkeydown = (e) => {
				if (!(a.disabled || l || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)) {
					if (e.key === "ArrowDown" || e.key === "ArrowUp") {
						e.preventDefault();
						let t = u;
						v(), (t || e.key === "ArrowUp") && g(e.key === "ArrowUp" ? -1 : 1);
					} else u && e.key === "Enter" ? (e.preventDefault(), d !== void 0 && !e.repeat && h(d)) : u && e.key === "Escape" && (e.preventDefault(), u = !1, _());
				}
			}, {
				root: n,
				update: function() {
					let t = e.props;
					m = function(e, t) {
						if (!Array.isArray(e) || !Array.isArray(t)) return null;
						let n = /* @__PURE__ */ new Map();
						for (let t of e) {
							if (!t || !lc(t.value) || !lc(t.label) || n.has(t.value) || t.group !== void 0 && typeof t.group != "string" || t.disabled !== void 0 && typeof t.disabled != "boolean" || t.keywords !== void 0 && (!Array.isArray(t.keywords) || [...t.keywords].some((e) => typeof e != "string"))) return null;
							n.set(t.value, t);
						}
						let r = /* @__PURE__ */ new Set();
						for (let e of t) {
							if (!lc(e) || r.has(e)) return null;
							r.add(e);
						}
						return {
							byValue: n,
							selected: r,
							toggle: function(e) {
								let i = n.get(e);
								if (!i?.disabled) {
									if (r.has(e)) return t.filter((t) => t !== e);
									if (i) return [...t, e];
								}
							}
						};
					}(t.options, t.selectedValues), r.textContent = typeof t.label == "string" && t.label.trim() || "Select options", a.placeholder = t.placeholder ?? "", a.disabled = !!t.disabled || !m;
					let n = i.querySelector("button:focus"), o;
					if (i.replaceChildren(), m) for (let e of m.selected) {
						let r = m.byValue.get(e), s = r?.label ?? e, c = document.createElement("button");
						c.type = "button", c.value = e, n?.value === e && (o = c), c.disabled = a.disabled || !!r?.disabled, c.textContent = s + (c.disabled ? "" : " ×"), c.setAttribute("aria-label", c.disabled ? s : (t.labels?.remove ?? "Remove") + " · " + s), c.onmousedown = (e) => e.preventDefault(), c.onclick = () => {
							a.focus({ preventScroll: !0 }), h(e);
						}, i.append(c);
					}
					n && !a.disabled && (o && !o.disabled ? o : a).focus({ preventScroll: !0 }), _();
				}
			};
		}(n);
		return t.view || n.setState({ view: r }, { render: !1 }), r.update(), r.root;
	}
}, 
// lib/components/multi-select/MultiSelect.tsx
el = t(dc), tl = (e) => {
	let t = document.createElement(dc.name);
	return t.setProps(e), t;
};
export { nn as Accordion, M as AccordionSpec, an as Alert, N as AlertSpec, tn as AshAccordion, rn as AshAlert, dt as AshAvatar, at as AshBadge, r as AshBox, rt as AshButton, lt as AshCard, ci as AshCheckbox, lr as AshCommandPalette, as as AshDataChart, us as AshDataHeatmap, ts as AshDataTable, et as AshDivider, dr as AshField, ni as AshInput, ue as AshLayout, ir as AshLoading, sa as AshModal, el as AshMultiSelect, ao as AshNavigation, so as AshNavigationItem, sc as AshNotificationList, ua as AshPopover, ln as AshProgress, ui as AshRadio, oi as AshSelect, na as AshSlider, ce as AshSurface, ea as AshSwitch, st as AshTag, ia as AshTextField, ii as AshTextarea, on as AshToast, to as AshTooltip, nc as AshTreeView, nt as AshTypography, en as Avatar, j as AvatarSpec, ot as Badge, O as BadgeSpec, se as Box, x as BoxSpec, it as Button, D as ButtonSpec, ut as Card, A as CardSpec, li as Checkbox, H as CheckboxSpec, ur as CommandPalette, R as CommandPaletteSpec, os as DataChart, is as DataChartSpec, ds as DataHeatmap, ls as DataHeatmapSpec, ns as DataTable, es as DataTableSpec, tt as Divider, w as DividerSpec, ei as Field, z as FieldSpec, ri as Input, ti as InputSpec, de as Layout, C as LayoutSpec, ar as Loading, I as LoadingSpec, ca as Modal, oa as ModalSpec, tl as MultiSelect, dc as MultiSelectSpec, oo as Navigation, co as NavigationItem, io as NavigationItemSpec, ro as NavigationSpec, cc as NotificationList, oc as NotificationListSpec, da as Popover, la as PopoverSpec, un as Progress, F as ProgressSpec, di as Radio, U as RadioSpec, si as Select, V as SelectSpec, ra as Slider, G as SliderSpec, le as Surface, S as SurfaceSpec, ta as Switch, W as SwitchSpec, ct as Tag, k as TagSpec, aa as TextField, K as TextFieldSpec, ai as Textarea, B as TextareaSpec, sn as Toast, P as ToastSpec, no as Tooltip, eo as TooltipSpec, rc as TreeView, Q as TreeViewSpec, E as Typography, T as TypographySpec, f as activateDialog, n as createReactComponent, a as createWebComponent, t as registerWebComponent, cn as showToast };
