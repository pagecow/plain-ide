/* ============================================================================
   Plain IDE — syntax highlighter
   A small, dependency-free tokenizer. A file is tokenized once and returned as
   one HTML string per line, so rendering can be chunked and cached per tab.
   Exposes window.PlainHighlight = { highlightLines, detectLang, langLabel, langDot }.
   ============================================================================ */
(function (global) {
  'use strict';

  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; }); }
  function set(s) { var out = new Set(); s.split(/\s+/).forEach(function (w) { if (w) out.add(w); }); return out; }
  var EMPTY = new Set();

  /* ------------------------------------------------------------------ sets */

  var JS_KW = set('const let var function class extends static async await yield import export from default new delete typeof instanceof void this super enum interface type implements declare namespace module as is keyof readonly public private protected abstract override satisfies infer asserts global package');
  var JS_CTRL = set('if else for while do switch case break continue return try catch finally throw with debugger in of');
  var JS_CONST = set('true false null undefined NaN Infinity');
  var JS_TYPES = set('Array Object String Number Boolean Symbol BigInt Promise Map Set WeakMap WeakSet Date RegExp Error JSON Math Reflect Proxy Intl Uint8Array Uint16Array Uint32Array Int8Array Int16Array Int32Array Float32Array Float64Array ArrayBuffer DataView Function');

  var PY_KW = set('def class import from as lambda global nonlocal yield async await');
  var PY_CTRL = set('if elif else for while with try except finally return pass break continue raise assert del in not is and or match case');
  var PY_CONST = set('True False None self');
  var PY_BUILTIN = set('print len range str int float list dict set tuple open input type isinstance getattr setattr super enumerate zip map filter sorted sum min max abs any all bool bytes repr format id hash dir vars next iter');

  var RS_KW = set('fn let mut const static struct enum trait impl pub use mod crate super self Self where unsafe extern dyn ref move box async await as type');
  var RS_CTRL = set('if else match loop while for in return break continue');
  var RS_CONST = set('true false None Some Ok Err');
  var RS_TYPES = set('String str Vec HashMap BTreeMap HashSet Option Result Box Rc Arc Cell RefCell i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 usize isize bool char');

  var GO_KW = set('package import func var const type struct interface map chan go defer select range make new');
  var GO_CTRL = set('if else for switch case default break continue return fallthrough go defer select');
  var GO_CONST = set('true false nil iota');
  var GO_TYPES = set('int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 string bool byte rune error any');

  var JVM_KW = set('class interface enum extends implements public private protected static final abstract synchronized volatile transient native package import new this super interface record sealed permits fun val var object data companion suspend when inline value operator lateinit');
  var JVM_CTRL = set('if else for while do switch case default break continue return try catch finally throw when yield');
  var JVM_CONST = set('true false null');
  var JVM_TYPES = set('String Integer Long Double Float Boolean Object List Map Set ArrayList HashMap HashSet Exception Runnable Thread Byte Short Character');

  var C_KW = set('struct union enum typedef static extern const volatile register inline sizeof unsigned signed void int char float double long short auto class namespace template public private protected virtual override final new delete this using nullptr true false typename wchar_t bool');
  var C_CTRL = set('if else for while do switch case default break continue return goto try catch throw');
  var C_TYPES = set('int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t size_t ssize_t ptrdiff_t FILE std vector string map set unique_ptr shared_ptr');

  var CS_KW = set('using namespace class struct interface enum public private protected internal static readonly const virtual override abstract sealed async await new this base null true false var string int long double float decimal bool byte char object dynamic event delegate');
  var CS_CTRL = set('if else for foreach while do switch case default break continue return try catch finally throw yield from in is as');
  var CS_TYPES = set('String Int32 Int64 Double Single Boolean Object List Dictionary IEnumerable Task Exception Console Math DateTime');

  var SWIFT_KW = set('let var func class struct enum protocol extension import public private internal fileprivate open static final override init deinit self Self super guard defer lazy weak unowned mutating async await throws rethrows try catch as is in where some any typealias associatedtype');
  var SWIFT_CTRL = set('if else for while repeat switch case default break continue return throw do');
  var SWIFT_CONST = set('true false nil');
  var SWIFT_TYPES = set('String Int Double Float Bool Array Dictionary Set Optional Result Error Character Data Date URL');

  var DART_KW = set('class extends implements with mixin abstract final const var late required static async await yield import export library part typedef enum new this super get set factory operator covariant');
  var DART_CTRL = set('if else for while do switch case default break continue return try catch finally throw in is as switch');
  var DART_CONST = set('true false null');
  var DART_TYPES = set('int double num String bool List Map Set Future Stream dynamic void Object');

  var PHP_KW = set('function class extends implements interface trait public private protected static abstract final new clone namespace use require require_once include include_once global echo print isset unset empty list array as instanceof insteadof');
  var PHP_CTRL = set('if else elseif endif for foreach endforeach while endwhile do switch case default break continue return try catch finally throw match');
  var PHP_CONST = set('true false null $this self parent');
  var PHP_TYPES = set('int float string bool array object callable void mixed iterable Closure Exception DateTime');

  var RB_KW = set('def end module class begin rescue ensure yield block_given? attr_accessor attr_reader attr_writer require require_relative include extend lambda proc do return');
  var RB_CTRL = set('if elsif else unless while until for do then case when break next redo retry return raise rescue ensure end');
  var RB_CONST = set('true false nil self');

  var SH_KW = set('if then else elif fi for while until do done case esac function in return export local readonly declare source alias unset set trap coproc select');
  var SH_CONST = set('true false');
  var SH_BUILTIN = set('echo printf read cd pwd test mkdir rm cp mv ls cat grep sed awk find wc head tail sort uniq cut tr xargs chmod exit sleep kill');

  var SQL_KW = set('select from where insert into values update set delete create table index view drop alter add primary key foreign references join left right inner outer full on group by order having limit offset distinct as and or not null is in like between union all case when then else end exists with returning cascade constraint default unique check');
  var SQL_TYPES = set('int integer bigint smallint decimal numeric float double text varchar char boolean date timestamp time serial uuid json jsonb bytea');
  var SQL_BUILTIN = set('count sum avg min max coalesce cast now lower upper length substring trim round abs');

  var LUA_KW = set('local function end then do while for if elseif else return break repeat until in require');
  var LUA_CTRL = set('if elseif else while for do return break repeat until then end');
  var LUA_CONST = set('true false nil self');
  var LUA_TYPES = set('string table math io os coroutine pairs ipairs print type tostring tonumber');

  /* ---------------------------------------------------------------- options */

  var CL_DEFAULTS = {
    lineComments: ['//'], blockComments: [['/*', '*/']], quotes: ['"', "'"],
    regex: false, decorator: false, dollarVars: false, jsonKeys: false,
    triple: false, fnFollow: true, caseInsensitive: false
  };
  function clike(o) {
    var out = {};
    for (var k in CL_DEFAULTS) out[k] = CL_DEFAULTS[k];
    for (var k2 in o) out[k2] = o[k2];
    return out;
  }

  var JS_OPTS = clike({ quotes: ['"', "'", '`'], regex: true, decorator: true, kw: JS_KW, ctrl: JS_CTRL, consts: JS_CONST, types: JS_TYPES });
  var JSON_OPTS = clike({ lineComments: ['//'], jsonKeys: true, quotes: ['"'], kw: EMPTY, ctrl: EMPTY, consts: set('true false null'), types: EMPTY });
  var PY_OPTS = clike({ lineComments: ['#'], blockComments: [], quotes: ['"', "'"], triple: true, decorator: true, kw: PY_KW, ctrl: PY_CTRL, consts: PY_CONST, types: EMPTY, builtins: PY_BUILTIN });
  var RS_OPTS = clike({ kw: RS_KW, ctrl: RS_CTRL, consts: RS_CONST, types: RS_TYPES });
  var GO_OPTS = clike({ quotes: ['"', '`'], kw: GO_KW, ctrl: GO_CTRL, consts: GO_CONST, types: GO_TYPES });
  var JVM_OPTS = clike({ decorator: true, kw: JVM_KW, ctrl: JVM_CTRL, consts: JVM_CONST, types: JVM_TYPES });
  var C_OPTS = clike({ kw: C_KW, ctrl: C_CTRL, consts: EMPTY, types: C_TYPES });
  var CS_OPTS = clike({ kw: CS_KW, ctrl: CS_CTRL, consts: EMPTY, types: CS_TYPES });
  var SWIFT_OPTS = clike({ kw: SWIFT_KW, ctrl: SWIFT_CTRL, consts: SWIFT_CONST, types: SWIFT_TYPES, decorator: true });
  var DART_OPTS = clike({ kw: DART_KW, ctrl: DART_CTRL, consts: DART_CONST, types: DART_TYPES, decorator: true });
  var PHP_OPTS = clike({ lineComments: ['//', '#'], quotes: ['"', "'"], dollarVars: true, kw: PHP_KW, ctrl: PHP_CTRL, consts: PHP_CONST, types: PHP_TYPES });
  var RB_OPTS = clike({ lineComments: ['#'], blockComments: [['=begin', '=end']], quotes: ['"', "'"], kw: RB_KW, ctrl: RB_CTRL, consts: RB_CONST, types: EMPTY, symbols: true });
  var SH_OPTS = clike({ lineComments: ['#'], blockComments: [], quotes: ['"', "'"], dollarVars: true, kw: SH_KW, ctrl: EMPTY, consts: SH_CONST, types: EMPTY, builtins: SH_BUILTIN });
  var SQL_OPTS = clike({ lineComments: ['--'], blockComments: [['/*', '*/']], quotes: ['"', "'"], caseInsensitive: true, kw: SQL_KW, ctrl: EMPTY, consts: set('null true false'), types: SQL_TYPES, builtins: SQL_BUILTIN });
  var LUA_OPTS = clike({ lineComments: ['--'], blockComments: [['--[[', ']]']], quotes: ['"', "'"], kw: LUA_KW, ctrl: LUA_CTRL, consts: LUA_CONST, types: LUA_TYPES });

  /* ---------------------------------------------------------------- helpers */

  function nextNonWs(text, i) {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r')) i++;
    return i < text.length ? text[i] : '';
  }
  function identStart(ch) { return /[A-Za-z_$@]/.test(ch); }
  function identPart(ch) { return /[\w$]/.test(ch); }
  var REGEX_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', 'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else', 'yield', 'await', '=>']);

  /* ------------------------------------------------------------ C-like lexer */

  function lexCLike(text, o) {
    var tokens = [];
    var i = 0, n = text.length;
    var prev = null;

    function push(s, cls) { if (s) tokens.push({ text: s, cls: cls || null }); }
    function has(s, w) { return s && s.has(w); }

    while (i < n) {
      var ch = text[i];

      /* whitespace */
      if (/\s/.test(ch)) {
        var j = i + 1;
        while (j < n && /\s/.test(text[j])) j++;
        push(text.slice(i, j), null);
        i = j;
        continue;
      }

      /* line comments */
      var matched = false;
      for (var li = 0; li < o.lineComments.length; li++) {
        var lc = o.lineComments[li];
        if (text.startsWith(lc, i)) {
          var le = text.indexOf('\n', i);
          if (le < 0) le = n;
          push(text.slice(i, le), 'com');
          i = le;
          matched = true;
          break;
        }
      }
      if (matched) continue;

      /* block comments */
      for (var bi = 0; bi < o.blockComments.length; bi++) {
        var open = o.blockComments[bi][0], close = o.blockComments[bi][1];
        if (text.startsWith(open, i)) {
          var be = text.indexOf(close, i + open.length);
          be = be < 0 ? n : be + close.length;
          push(text.slice(i, be), 'com');
          i = be;
          matched = true;
          break;
        }
      }
      if (matched) continue;

      /* triple-quoted strings (python) */
      if (o.triple) {
        var tq = null;
        if (text.startsWith('"""', i)) tq = '"""';
        else if (text.startsWith("'''", i)) tq = "'''";
        if (tq) {
          var te = text.indexOf(tq, i + 3);
          te = te < 0 ? n : te + 3;
          push(text.slice(i, te), 'str');
          i = te;
          prev = 'str';
          continue;
        }
      }

      /* regex literals (js) */
      if (o.regex && ch === '/' && REGEX_PREV.has(prev === null ? '' : prev)) {
        var rj = i + 1, inClass = false, closed = false;
        while (rj < n) {
          var rc = text[rj];
          if (rc === '\\') { rj += 2; continue; }
          if (rc === '\n') break;
          if (rc === '[') inClass = true;
          else if (rc === ']') inClass = false;
          else if (rc === '/' && !inClass) { rj++; closed = true; break; }
          rj++;
        }
        if (closed) {
          while (rj < n && /[a-z]/.test(text[rj])) rj++;
          push(text.slice(i, rj), 'str');
          i = rj;
          prev = 'str';
          continue;
        }
      }

      /* strings */
      if (o.quotes.indexOf(ch) >= 0) {
        var sj = i + 1;
        while (sj < n) {
          var sc = text[sj];
          if (sc === '\\') { sj += 2; continue; }
          if (sc === ch) { sj++; break; }
          if (sc === '\n' && ch !== '`' && !o.triple) break;
          sj++;
        }
        var sCls = (o.jsonKeys && nextNonWs(text, sj) === ':') ? 'key' : 'str';
        push(text.slice(i, sj), sCls);
        i = sj;
        prev = 'str';
        continue;
      }

      /* numbers */
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
        var nm = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\.?\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 64));
        if (nm) {
          var nj = i + nm[0].length;
          if (text[nj] === 'n' || text[nj] === 'f') nj++;
          push(text.slice(i, nj), 'num');
          i = nj;
          prev = 'num';
          continue;
        }
      }

      /* identifiers */
      if (identStart(ch)) {
        var ij = i + 1;
        while (ij < n && identPart(text[ij])) ij++;
        var word = text.slice(i, ij);
        if (ch === '@' && o.decorator) { push(word, 'fn'); i = ij; prev = 'fn'; continue; }
        if (ch === '$' && o.dollarVars) { push(word, 'var'); i = ij; prev = 'var'; continue; }
        var lookup = o.caseInsensitive ? word.toLowerCase() : word;
        var cls = null;
        if (has(o.kw, lookup)) cls = 'kw';
        else if (has(o.ctrl, lookup)) cls = 'ctrl';
        else if (has(o.consts, lookup)) cls = 'kw';
        else if (has(o.types, word)) cls = 'type';
        else if (has(o.builtins, word)) cls = 'fn';
        else if (prev === 'def' || prev === 'function' || prev === 'fn' || prev === 'func') cls = 'fn';
        else if (prev === 'class' || prev === 'interface' || prev === 'type' || prev === 'enum' || prev === 'new' || prev === 'struct' || prev === 'trait' || prev === 'impl') cls = 'type';
        else if (prev === ':' && o.symbols) cls = 'str';
        else if (/^[A-Z][A-Za-z0-9_$]*$/.test(word) && word.length > 1) cls = 'type';
        else if (o.fnFollow !== false && nextNonWs(text, ij) === '(') cls = 'fn';
        else cls = 'var';
        push(word, cls);
        i = ij;
        prev = word;
        continue;
      }

      /* operators and punctuation */
      if (/[+\-*/%=<>!&|^~?:;,.(){}\[\]@#\\]/.test(ch)) {
        push(ch, 'op');
        i++;
        prev = ch;
        continue;
      }

      push(ch, null);
      i++;
    }
    return tokens;
  }

  /* ----------------------------------------------------------- markup lexer */

  function pushEntityText(s, tokens) {
    if (!s) return;
    var re = /&[a-zA-Z#0-9]+;/g, last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) tokens.push({ text: s.slice(last, m.index), cls: null });
      tokens.push({ text: m[0], cls: 'num' });
      last = m.index + m[0].length;
    }
    if (last < s.length) tokens.push({ text: s.slice(last), cls: null });
  }

  function lexMarkup(text) {
    var tokens = [];
    var i = 0, n = text.length;
    while (i < n) {
      if (text.startsWith('<!--', i)) {
        var ce = text.indexOf('-->', i + 4);
        ce = ce < 0 ? n : ce + 3;
        tokens.push({ text: text.slice(i, ce), cls: 'com' });
        i = ce;
        continue;
      }
      var ch = text[i];
      if (ch === '<') {
        if (text.startsWith('<!', i) || text.startsWith('<?', i)) {
          var de = text.indexOf('>', i);
          de = de < 0 ? n : de + 1;
          tokens.push({ text: text.slice(i, de), cls: 'meta' });
          i = de;
          continue;
        }
        var tagM = /^<\/?([A-Za-z][\w:.-]*)/.exec(text.slice(i));
        if (!tagM) { tokens.push({ text: '<', cls: 'op' }); i++; continue; }
        var j = i + tagM[0].length;
        tokens.push({ text: tagM[0].startsWith('</') ? '</' : '<', cls: 'op' });
        tokens.push({ text: tagM[1], cls: 'tag' });
        while (j < n) {
          var c = text[j];
          if (c === '>') { tokens.push({ text: '>', cls: 'op' }); j++; break; }
          if (c === '/' && text[j + 1] === '>') { tokens.push({ text: '/>', cls: 'op' }); j += 2; break; }
          if (/\s/.test(c)) {
            var wj = j + 1;
            while (wj < n && /\s/.test(text[wj])) wj++;
            tokens.push({ text: text.slice(j, wj), cls: null });
            j = wj;
            continue;
          }
          if (c === '"' || c === "'") {
            var qj = j + 1;
            while (qj < n) {
              if (text[qj] === '\\') { qj += 2; continue; }
              if (text[qj] === c) { qj++; break; }
              qj++;
            }
            tokens.push({ text: text.slice(j, qj), cls: 'str' });
            j = qj;
            continue;
          }
          if (c === '=') { tokens.push({ text: '=', cls: 'op' }); j++; continue; }
          if (/[^\s>\/=]/.test(c)) {
            var ak = j + 1;
            while (ak < n && /[^\s>\/=]/.test(text[ak])) ak++;
            tokens.push({ text: text.slice(j, ak), cls: 'attr' });
            j = ak;
            continue;
          }
          tokens.push({ text: c, cls: null });
          j++;
        }
        i = j;
        continue;
      }
      var te = text.indexOf('<', i);
      if (te < 0) te = n;
      pushEntityText(text.slice(i, te), tokens);
      i = te;
    }
    return tokens;
  }

  /* -------------------------------------------------------------- css lexer */

  function lexCss(text) {
    var tokens = [];
    var i = 0, n = text.length, depth = 0;
    while (i < n) {
      var ch = text[i];
      if (text.startsWith('/*', i)) {
        var ce = text.indexOf('*/', i + 2);
        ce = ce < 0 ? n : ce + 2;
        tokens.push({ text: text.slice(i, ce), cls: 'com' });
        i = ce;
        continue;
      }
      if (/\s/.test(ch)) {
        var wj = i + 1;
        while (wj < n && /\s/.test(text[wj])) wj++;
        tokens.push({ text: text.slice(i, wj), cls: null });
        i = wj;
        continue;
      }
      if (ch === '"' || ch === "'") {
        var qj = i + 1;
        while (qj < n) {
          if (text[qj] === '\\') { qj += 2; continue; }
          if (text[qj] === ch) { qj++; break; }
          if (text[qj] === '\n') break;
          qj++;
        }
        tokens.push({ text: text.slice(i, qj), cls: 'str' });
        i = qj;
        continue;
      }
      if (ch === '{') { depth++; tokens.push({ text: ch, cls: 'op' }); i++; continue; }
      if (ch === '}') { depth = Math.max(0, depth - 1); tokens.push({ text: ch, cls: 'op' }); i++; continue; }
      if (ch === '@') {
        var am = /^@[\w-]+/.exec(text.slice(i));
        if (am) { tokens.push({ text: am[0], cls: 'kw' }); i += am[0].length; continue; }
        tokens.push({ text: ch, cls: 'op' }); i++; continue;
      }
      if (ch === '#') {
        var hm = /^#[0-9a-fA-F]{3,8}\b/.exec(text.slice(i));
        if (hm) { tokens.push({ text: hm[0], cls: 'num' }); i += hm[0].length; continue; }
        var im = /^#[\w-]+/.exec(text.slice(i));
        if (im) { tokens.push({ text: im[0], cls: 'tag' }); i += im[0].length; continue; }
        tokens.push({ text: ch, cls: 'op' }); i++; continue;
      }
      if (ch === '!') {
        var nm = /^!important/.exec(text.slice(i));
        if (nm) { tokens.push({ text: nm[0], cls: 'kw' }); i += nm[0].length; continue; }
        tokens.push({ text: ch, cls: 'op' }); i++; continue;
      }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
        var dm = /^\d*\.?\d+([a-z%]{1,4})?/.exec(text.slice(i));
        if (dm) { tokens.push({ text: dm[0], cls: 'num' }); i += dm[0].length; continue; }
      }
      if (/[\w-]/.test(ch)) {
        var ij = i + 1;
        while (ij < n && /[\w-]/.test(text[ij])) ij++;
        var word = text.slice(i, ij);
        var nxt = nextNonWs(text, ij);
        var cls;
        if (nxt === '(') cls = 'fn';
        else if (depth > 0 && nxt === ':') cls = 'attr';
        else if (depth > 0) cls = 'var';
        else cls = 'tag';
        tokens.push({ text: word, cls: cls });
        i = ij;
        continue;
      }
      if (/[;:,>+~*()[\]="'\/\\%]/.test(ch)) { tokens.push({ text: ch, cls: 'op' }); i++; continue; }
      tokens.push({ text: ch, cls: null });
      i++;
    }
    return tokens;
  }

  /* --------------------------------------------------------- markdown lexer */

  function pushInline(text, tokens) {
    var re = /(`[^`]*`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[[^\]\n]*\]\([^)\s]*\))|(https?:\/\/\S+)|(<\S+>)/g;
    var last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) tokens.push({ text: text.slice(last, m.index), cls: null });
      var cls = 'bold';
      if (m[1]) cls = 'code';
      else if (m[2] || m[3]) cls = 'bold';
      else if (m[4] || m[5]) cls = 'italic';
      else if (m[6] || m[7]) cls = 'link';
      else if (m[8]) cls = 'tag';
      tokens.push({ text: m[0], cls: cls });
      last = m.index + m[0].length;
    }
    if (last < text.length) tokens.push({ text: text.slice(last), cls: null });
  }

  function lexMarkdown(text) {
    var tokens = [];
    var lines = text.split('\n');
    var inFence = false;
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (li) tokens.push({ text: '\n', cls: null });
      var fm = /^\s*(```|~~~)/.exec(line);
      if (fm) { inFence = !inFence; tokens.push({ text: line, cls: 'meta' }); continue; }
      if (inFence) { tokens.push({ text: line, cls: 'str' }); continue; }
      var hm = /^(#{1,6})(\s+)(.*)$/.exec(line);
      if (hm) {
        tokens.push({ text: hm[1], cls: 'meta' });
        tokens.push({ text: hm[2], cls: null });
        tokens.push({ text: hm[3], cls: 'heading' });
        continue;
      }
      var qm = /^(\s*>+\s?)(.*)$/.exec(line);
      if (qm) { tokens.push({ text: qm[1], cls: 'meta' }); pushInline(qm[2], tokens); continue; }
      var lm = /^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/.exec(line);
      if (lm) { tokens.push({ text: lm[1], cls: 'kw' }); pushInline(lm[2], tokens); continue; }
      if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) { tokens.push({ text: line, cls: 'meta' }); continue; }
      pushInline(line, tokens);
    }
    return tokens;
  }

  /* ------------------------------------------------------- yaml/toml scanner */

  function scanValue(s, tokens) {
    var i = 0;
    while (i < s.length) {
      var ch = s[i];
      if (ch === '#' || ch === ';') { tokens.push({ text: s.slice(i), cls: 'com' }); return; }
      if (/\s/.test(ch)) {
        var wj = i + 1;
        while (wj < s.length && /\s/.test(s[wj])) wj++;
        tokens.push({ text: s.slice(i, wj), cls: null });
        i = wj;
        continue;
      }
      if (ch === '"' || ch === "'") {
        var qj = i + 1;
        while (qj < s.length) {
          if (ch === '"' && s[qj] === '\\') { qj += 2; continue; }
          if (s[qj] === ch) { qj++; break; }
          qj++;
        }
        tokens.push({ text: s.slice(i, qj), cls: 'str' });
        i = qj;
        continue;
      }
      if (/[-\d]/.test(ch)) {
        var nm = /^-?\d[\d_]*(?:\.\d+)?/.exec(s.slice(i));
        if (nm) { tokens.push({ text: nm[0], cls: 'num' }); i += nm[0].length; continue; }
      }
      var wm = /^[^\s#;,'"[\]]+/.exec(s.slice(i));
      if (!wm) { tokens.push({ text: ch, cls: null }); i++; continue; }
      var word = wm[0];
      var bare = word.replace(/[,:\]]+$/, '');
      if (/^(true|false|null|yes|no|on|off|True|False|None|~)$/.test(bare)) tokens.push({ text: word, cls: 'kw' });
      else tokens.push({ text: word, cls: 'var' });
      i += word.length;
    }
  }

  function lexYaml(text) {
    var tokens = [];
    var lines = text.split('\n');
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (li) tokens.push({ text: '\n', cls: null });
      if (!line) continue;
      var lead = /^\s*/.exec(line)[0];
      if (lead) tokens.push({ text: lead, cls: null });
      var rest = line.slice(lead.length);
      if (!rest) continue;
      if (rest.startsWith('#')) { tokens.push({ text: rest, cls: 'com' }); continue; }
      if (/^-\s*$/.test(rest)) { tokens.push({ text: rest, cls: 'op' }); continue; }
      var dash = /^(?:-\s+)+/.exec(rest);
      if (dash) {
        tokens.push({ text: dash[0], cls: 'op' });
        rest = rest.slice(dash[0].length);
        if (!rest) continue;
        if (rest.startsWith('#')) { tokens.push({ text: rest, cls: 'com' }); continue; }
      }
      var key = /^([^:#\s][^:#]*?)(\s*)(:)(?=\s|$)/.exec(rest);
      if (key) {
        tokens.push({ text: key[1], cls: 'key' });
        if (key[2]) tokens.push({ text: key[2], cls: null });
        tokens.push({ text: ':', cls: 'op' });
        scanValue(rest.slice(key[0].length), tokens);
        continue;
      }
      scanValue(rest, tokens);
    }
    return tokens;
  }

  function lexToml(text) {
    var tokens = [];
    var lines = text.split('\n');
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (li) tokens.push({ text: '\n', cls: null });
      if (!line) continue;
      var lead = /^\s*/.exec(line)[0];
      if (lead) tokens.push({ text: lead, cls: null });
      var trimmed = line.slice(lead.length);
      if (!trimmed) continue;
      if (trimmed.startsWith('#') || trimmed.startsWith(';')) { tokens.push({ text: trimmed, cls: 'com' }); continue; }
      var sec = /^\[{1,2}([^\]]+)\]{1,2}/.exec(trimmed);
      if (sec) {
        var full = sec[0];
        var open = /^\[{1,2}/.exec(full)[0];
        var close = /\]+$/.exec(full)[0];
        tokens.push({ text: open, cls: 'op' });
        tokens.push({ text: sec[1], cls: 'key' });
        tokens.push({ text: close, cls: 'op' });
        var after = trimmed.slice(full.length);
        if (after) scanValue(after, tokens);
        continue;
      }
      var kv = /^([^=:#\s][^=:]*?)(\s*)(=|:)(.*)$/.exec(trimmed);
      if (kv) {
        tokens.push({ text: kv[1], cls: 'key' });
        if (kv[2]) tokens.push({ text: kv[2], cls: null });
        tokens.push({ text: kv[3], cls: 'op' });
        scanValue(kv[4], tokens);
        continue;
      }
      scanValue(trimmed, tokens);
    }
    return tokens;
  }

  function lexDiff(text) {
    var tokens = [];
    var lines = text.split('\n');
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (li) tokens.push({ text: '\n', cls: null });
      if (!line) continue;
      var cls = null;
      if (/^(diff |index |--- |\+\+\+ |@@)/.test(line)) cls = 'meta';
      else if (line.startsWith('+')) cls = 'ins';
      else if (line.startsWith('-')) cls = 'del';
      tokens.push({ text: line, cls: cls });
    }
    return tokens;
  }

  /* ------------------------------------------------------------ definitions */

  var LANGS = {
    javascript: { label: 'JavaScript', dot: 'fd-js', exts: ['js', 'mjs', 'cjs', 'jsx'], lex: function (t) { return lexCLike(t, JS_OPTS); } },
    typescript: { label: 'TypeScript', dot: 'fd-ts', exts: ['ts', 'tsx', 'mts', 'cts'], lex: function (t) { return lexCLike(t, JS_OPTS); } },
    json: { label: 'JSON', dot: 'fd-json', exts: ['json', 'jsonc', 'json5', 'webmanifest', 'ipynb'], lex: function (t) { return lexCLike(t, JSON_OPTS); } },
    markup: { label: 'HTML', dot: 'fd-html', exts: ['html', 'htm', 'xhtml', 'xml', 'svg', 'vue', 'svelte', 'astro', 'rss', 'plist'], lex: lexMarkup },
    css: { label: 'CSS', dot: 'fd-css', exts: ['css', 'scss', 'less'], lex: lexCss },
    markdown: { label: 'Markdown', dot: 'fd-md', exts: ['md', 'markdown', 'mdx'], lex: lexMarkdown },
    python: { label: 'Python', dot: 'fd-py', exts: ['py', 'pyi', 'pyw'], lex: function (t) { return lexCLike(t, PY_OPTS); } },
    rust: { label: 'Rust', dot: 'fd-rs', exts: ['rs'], lex: function (t) { return lexCLike(t, RS_OPTS); } },
    go: { label: 'Go', dot: 'fd-go', exts: ['go'], lex: function (t) { return lexCLike(t, GO_OPTS); } },
    java: { label: 'Java / Kotlin', dot: 'fd-java', exts: ['java', 'kt', 'kts', 'scala', 'groovy'], lex: function (t) { return lexCLike(t, JVM_OPTS); } },
    c: { label: 'C / C++', dot: 'fd-c', exts: ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'ino'], lex: function (t) { return lexCLike(t, C_OPTS); } },
    csharp: { label: 'C#', dot: 'fd-c', exts: ['cs'], lex: function (t) { return lexCLike(t, CS_OPTS); } },
    swift: { label: 'Swift', dot: 'fd-c', exts: ['swift'], lex: function (t) { return lexCLike(t, SWIFT_OPTS); } },
    dart: { label: 'Dart', dot: 'fd-c', exts: ['dart'], lex: function (t) { return lexCLike(t, DART_OPTS); } },
    php: { label: 'PHP', dot: 'fd-php', exts: ['php', 'phtml'], lex: function (t) { return lexCLike(t, PHP_OPTS); } },
    ruby: { label: 'Ruby', dot: 'fd-rb', exts: ['rb', 'rake', 'gemspec', 'ru'], lex: function (t) { return lexCLike(t, RB_OPTS); } },
    shell: { label: 'Shell', dot: 'fd-sh', exts: ['sh', 'bash', 'zsh', 'ksh', 'fish', 'ps1'], lex: function (t) { return lexCLike(t, SH_OPTS); } },
    yaml: { label: 'YAML', dot: 'fd-yml', exts: ['yml', 'yaml'], lex: lexYaml },
    toml: { label: 'TOML / INI', dot: 'fd-yml', exts: ['toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'editorconfig', 'gitconfig'], lex: lexToml },
    sql: { label: 'SQL', dot: 'fd-sql', exts: ['sql'], lex: function (t) { return lexCLike(t, SQL_OPTS); } },
    lua: { label: 'Lua', dot: 'fd-file', exts: ['lua'], lex: function (t) { return lexCLike(t, LUA_OPTS); } },
    diff: { label: 'Diff', dot: 'fd-file', exts: ['diff', 'patch'], lex: lexDiff },
    text: { label: 'Plain Text', dot: 'fd-file', exts: [], lex: null }
  };

  var EXT_MAP = {};
  Object.keys(LANGS).forEach(function (id) {
    LANGS[id].exts.forEach(function (e) { EXT_MAP[e] = id; });
  });

  var NAME_MAP = { 'dockerfile': 'shell', 'makefile': 'shell', 'gemfile': 'ruby', 'rakefile': 'ruby', 'procfile': 'shell', '.gitignore': 'shell', '.npmrc': 'toml', '.env': 'toml' };

  function detectLang(name) {
    var base = String(name).split(/[/\\]/).pop().toLowerCase();
    if (NAME_MAP[base]) return NAME_MAP[base];
    if (base.indexOf('readme') === 0) return 'markdown';
    var dot = base.lastIndexOf('.');
    if (dot > 0) {
      var ext = base.slice(dot + 1);
      if (EXT_MAP[ext]) return EXT_MAP[ext];
    }
    return 'text';
  }

  /* -------------------------------------------------------------- token→HTML */

  function tokensToLines(tokens) {
    var lines = [[]];
    var cur = lines[0];
    for (var ti = 0; ti < tokens.length; ti++) {
      var tk = tokens[ti];
      if (!tk.text) continue;
      var parts = tk.text.split('\n');
      for (var k = 0; k < parts.length; k++) {
        if (k > 0) { cur = []; lines.push(cur); }
        if (parts[k] !== '') cur.push({ text: parts[k], cls: tk.cls });
      }
    }
    return lines;
  }

  function partsToHtml(parts) {
    if (parts.length === 0) return '';
    if (parts.length === 1 && !parts[0].cls) return esc(parts[0].text);
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      out += p.cls ? '<span class="tk-' + p.cls + '">' + esc(p.text) + '</span>' : esc(p.text);
    }
    return out;
  }

  function plainLines(text) {
    return text.split('\n').map(esc);
  }

  function highlightLines(text, langId) {
    text = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    var lang = LANGS[langId];
    if (!lang || !lang.lex) return plainLines(text);
    var tokens;
    try { tokens = lang.lex(text); } catch (e) { return plainLines(text); }
    return tokensToLines(tokens).map(partsToHtml);
  }

  global.PlainHighlight = {
    highlightLines: highlightLines,
    detectLang: detectLang,
    langLabel: function (id) { return (LANGS[id] && LANGS[id].label) || 'Plain Text'; },
    langDot: function (id) { return (LANGS[id] && LANGS[id].dot) || 'fd-file'; }
  };
})(window);
