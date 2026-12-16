// JSON for ExtendScript. Premiere's ExtendScript engine is ES3 and may have no
// JSON object; every bridge call in ppro.ts returns JSON.stringify output and
// reads JSON.parse input. Only defined when the host has none.
if (typeof JSON !== "object" || JSON === null) {
  $.global.JSON = (function () {
    // Escapes by char code. An earlier regex version came out of the build
    // with raw line-separator characters and failed to parse.
    var meta = { 8: "\\b", 9: "\\t", 10: "\\n", 12: "\\f", 13: "\\r", 34: '\\"', 92: "\\\\" };
    function quote(s) {
      var out = "", i, c;
      for (i = 0; i < s.length; i++) {
        c = s.charCodeAt(i);
        if (meta[c]) out += meta[c];
        else if (c < 32 || (c >= 127 && c <= 159) || c === 0x2028 || c === 0x2029) out += "\\u" + ("0000" + c.toString(16)).slice(-4);
        else out += s.charAt(i);
      }
      return '"' + out + '"';
    }
    function str(v) {
      var i, parts, k;
      if (v === null || v === undefined) return "null";
      switch (typeof v) {
        case "string": return quote(v);
        case "number": return isFinite(v) ? String(v) : "null";
        case "boolean": return String(v);
        case "function": return undefined;
      }
      if (v instanceof Array) {
        parts = [];
        for (i = 0; i < v.length; i++) {
          var item = str(v[i]);
          parts.push(item === undefined ? "null" : item);
        }
        return "[" + parts.join(",") + "]";
      }
      parts = [];
      for (k in v) {
        if (Object.prototype.hasOwnProperty.call(v, k)) {
          var val = str(v[k]);
          if (val !== undefined) parts.push(quote(k) + ":" + val);
        }
      }
      return "{" + parts.join(",") + "}";
    }
    function parse(text) {
      text = String(text);
      // Same safety check as json2: only JSON tokens may remain once strings,
      // numbers and literals are stripped out.
      var stripped = text
        .replace(/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g, "@")
        .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]")
        .replace(/(?:^|:|,)(?:\s*\[)+/g, "");
      if (/^[\],:{}\s]*$/.test(stripped)) {
        return eval("(" + text + ")");
      }
      throw new SyntaxError("JSON.parse");
    }
    return { stringify: str, parse: parse };
  })();
}
