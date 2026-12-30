/**
 * 林楊五金官網產品後台 — Google Apps Script 後端
 *
 * 使用方式：
 * 1. 建立一個 Google 試算表。
 * 2. 在試算表中點「擴充功能 → Apps Script」，把本檔全部內容貼上。
 * 3. 先執行一次 setup()，依畫面指示授權。
 * 4. 部署為 Web App：執行身分選「我」，存取權選「任何人」。
 * 5. 把部署網址填到 admin.html 與前台程式的 API_URL。
 *
 * 重要：部署後請立刻到後台改掉預設密碼。
 * 若 settings 分頁沒有 admin_password，系統會使用下面的預設密碼。
 */
var DEFAULT_PASSWORD = 'CHANGE_ME';

var PRODUCTS_SHEET = 'products';
var CATEGORIES_SHEET = 'categories';
var SETTINGS_SHEET = 'settings';

var PRODUCT_HEADERS = [
  'id', 'section', 'brand', 'category_id',
  'name_zh', 'name_en', 'description_zh', 'description_en',
  'specs_zh', 'specs_en', 'price', 'image', 'image_alt',
  'status', 'sort', 'updated_at', 'in_stock'
];

var CATEGORY_HEADERS = ['section', 'category_id', 'name_zh', 'name_en', 'sort'];
var SETTING_HEADERS = ['key', 'value'];

var VALID_SECTIONS = ['center', 'total', 'devon'];
var VALID_STATUSES = ['draft', 'active', 'disabled'];

/* ============================================================
 * 一鍵初始化
 * ============================================================ */

/**
 * 建立分頁、表頭、預設分類與預設設定。
 * 已存在的資料不會被覆蓋；重複執行也安全。
 */
function setup() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var productsSheet = ensureSheet_(PRODUCTS_SHEET, PRODUCT_HEADERS);
    var categoriesSheet = ensureSheet_(CATEGORIES_SHEET, CATEGORY_HEADERS);
    var settingsSheet = ensureSheet_(SETTINGS_SHEET, SETTING_HEADERS);

    // 預設分類：只補上不存在的（以 section + category_id 判斷），不覆蓋既有列。
    var existing = {};
    readRows_(categoriesSheet, CATEGORY_HEADERS).forEach(function (row) {
      existing[row.section + '|' + row.category_id] = true;
    });
    defaultCategories_().forEach(function (cat) {
      var key = cat.section + '|' + cat.category_id;
      if (!existing[key]) {
        categoriesSheet.appendRow([
          cat.section, cat.category_id, cat.name_zh, cat.name_en, cat.sort
        ]);
      }
    });

    // 預設設定：只在缺少時寫入，不覆蓋已改過的密碼。
    var settings = readSettings_();
    if (!settings.admin_password) {
      setSetting_('admin_password', DEFAULT_PASSWORD);
    }
    if (settings.drive_folder_id === undefined) {
      setSetting_('drive_folder_id', '');
    }

    // 讓試算表比較好讀：凍結表頭、欄寬自動調整（失敗不影響功能）。
    [productsSheet, categoriesSheet, settingsSheet].forEach(function (sheet) {
      try {
        sheet.setFrozenRows(1);
        sheet.autoResizeColumns(1, sheet.getLastColumn());
      } catch (e) { /* 忽略外觀調整錯誤 */ }
    });

    return 'setup 完成：products / categories / settings 分頁已就緒。請部署 Web App 後到後台改密碼。';
  } finally {
    lock.releaseLock();
  }
}

function defaultCategories_() {
  return [
    // 產品中心
    { section: 'center', category_id: 'tools',       name_zh: '手工具',       name_en: 'Hand Tools',            sort: 1 },
    { section: 'center', category_id: 'power',       name_zh: '電動工具',     name_en: 'Power Tools',           sort: 2 },
    { section: 'center', category_id: 'fasteners',   name_zh: '螺絲緊固件',   name_en: 'Fasteners',             sort: 3 },
    { section: 'center', category_id: 'safety',      name_zh: '工業安全用品', name_en: 'Industrial Safety',     sort: 4 },
    { section: 'center', category_id: 'cleaning',    name_zh: '工業清潔',     name_en: 'Industrial Cleaning',   sort: 5 },
    { section: 'center', category_id: 'consumables', name_zh: '五金耗材',     name_en: 'Hardware Consumables',  sort: 6 },
    // TOTAL
    { section: 'total', category_id: 'electric tool', name_zh: '電動工具',       name_en: 'Electric Tools',   sort: 1 },
    { section: 'total', category_id: 'safety gear',   name_zh: '工程.防護用具',  name_en: 'Safety Gear',      sort: 2 },
    { section: 'total', category_id: 'diy tools',     name_zh: '家用五金',       name_en: 'DIY Tools',        sort: 3 },
    // DEVON
    { section: 'devon', category_id: 'drilling',              name_zh: '鑽孔鎖固',       name_en: 'Drilling & Fastening', sort: 1 },
    { section: 'devon', category_id: 'cutting',               name_zh: '切割工具',       name_en: 'Cutting Tools',        sort: 2 },
    { section: 'devon', category_id: 'battery',               name_zh: '充電系統與配件', name_en: 'Batteries & Chargers', sort: 3 },
    { section: 'devon', category_id: 'electric drill/wrench', name_zh: '電鑽/板手',      name_en: 'Electric Drills & Wrenches', sort: 4 }
  ];
}

/* ============================================================
 * GET：前台讀取（公開，只回啟用中產品）
 * ============================================================ */

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    if (!params.action) {
      return json_({ ok: true, service: 'lin-yang-products', message: 'API 運作中' });
    }
    if (params.action === 'products') {
      var section = String(params.section || 'center');
      if (VALID_SECTIONS.indexOf(section) === -1) {
        return json_({ ok: false, error: 'section 不正確，請用 center / total / devon' });
      }
      var format = String(params.format || (section === 'center' ? 'center' : 'brand'));
      return json_(publicProducts_(section, format));
    }
    return json_({ ok: false, error: '不支援的 action：' + params.action });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function publicProducts_(section, format) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'products_' + section + '_' + format;
  var cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* 快取損壞就重抓 */ }
  }
  var result = buildPublicProducts_(section, format);
  try { cache.put(cacheKey, JSON.stringify(result), 600); } catch (e) { }
  return result;
}

function clearProductCache_() {
  var cache = CacheService.getScriptCache();
  var keys = [];
  VALID_SECTIONS.forEach(function (section) {
    keys.push('products_' + section + '_center');
    keys.push('products_' + section + '_brand');
  });
  cache.removeAll(keys);
}

function buildPublicProducts_(section, format) {
  var categories = readRows_(sheet_(CATEGORIES_SHEET), CATEGORY_HEADERS)
    .filter(function (c) { return c.section === section; })
    .sort(bySort_);

  var categoryById = {};
  categories.forEach(function (c) { categoryById[c.category_id] = c; });

  var products = readRows_(sheet_(PRODUCTS_SHEET), PRODUCT_HEADERS)
    .filter(function (p) { return p.section === section && p.status === 'active'; })
    .sort(bySort_);

  if (format === 'center') {
    return {
      ok: true,
      section: section,
      categories: categories.map(function (c) {
        return { id: c.category_id, name: { zh: c.name_zh, en: c.name_en } };
      }),
      products: products.map(function (p) {
        var cat = categoryById[p.category_id] || {};
        return {
          id: p.id,
          category: p.category_id,
          name: { zh: p.name_zh, en: p.name_en },
          categoryName: { zh: cat.name_zh || '', en: cat.name_en || '' },
          img: p.image,
          desc: { zh: p.description_zh, en: p.description_en },
          specs: { zh: splitLines_(p.specs_zh), en: splitLines_(p.specs_en) },
          price: p.price,
          inStock: isInStock_(p)
        };
      })
    };
  }

  // brand 格式（TOTAL / DEVON）
  return {
    ok: true,
    section: section,
    categories: categories.map(function (c) {
      return { id: c.category_id, name: c.name_zh };
    }),
    products: products.map(function (p) {
      return {
        category: p.category_id,
        name: p.name_zh,
        description: p.description_zh,
        image: p.image,
        imageAlt: p.image_alt || p.name_zh,
        price: p.price,
        inStock: isInStock_(p)
      };
    })
  };
}

/* ============================================================
 * POST：後台操作（需密碼）
 * 前台以 text/plain 送 JSON，避免 CORS preflight。
 * ============================================================ */

function doPost(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
    var action = String(body.action || '');

    if (action === 'login') {
      return json_(checkPassword_(body.password)
        ? { ok: true, message: '登入成功' }
        : { ok: false, error: '密碼錯誤' });
    }

    // 以下全部需要密碼
    if (!checkPassword_(body.password)) {
      return json_({ ok: false, error: '密碼錯誤或未登入' });
    }

    switch (action) {
      case 'list':           return json_(listAll_());
      case 'save':           return json_(withLock_(function () { return saveProduct_(body.product || body); }));
      case 'delete':         return json_(withLock_(function () { return deleteProduct_(body.id); }));
      case 'setStatus':      return json_(withLock_(function () { return setStatus_(body.id, body.status); }));
      case 'setInStock':     return json_(withLock_(function () { return setInStock_(body.id, body.in_stock); }));
      case 'saveCategory':   return json_(withLock_(function () { return saveCategory_(body.category || body); }));
      case 'deleteCategory': return json_(withLock_(function () { return deleteCategory_(body.section, body.category_id); }));
      case 'uploadImage':    return json_(withLock_(function () { return uploadImage_(body); }));
      case 'changePassword': return json_(withLock_(function () { return changePassword_(body); }));
      default:
        return json_({ ok: false, error: '不支援的 action：' + action });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function listAll_() {
  var products = readRows_(sheet_(PRODUCTS_SHEET), PRODUCT_HEADERS).sort(bySort_);
  var categories = readRows_(sheet_(CATEGORIES_SHEET), CATEGORY_HEADERS).sort(bySort_);
  return { ok: true, products: products, categories: categories };
}

function saveProduct_(input) {
  var p = normalizeProduct_(input || {});
  if (VALID_SECTIONS.indexOf(p.section) === -1) {
    return { ok: false, error: '區域不正確（center / total / devon）' };
  }
  if (!p.name_zh && !p.name_en) {
    return { ok: false, error: '產品名稱至少要填中文或英文其中一個' };
  }
  if (VALID_STATUSES.indexOf(p.status) === -1) p.status = 'draft';
  autoTranslate_(p);
  if (!p.id) p.id = generateId_(p.section);
  p.updated_at = new Date().toISOString();

  var sheet = ensureSheet_(PRODUCTS_SHEET, PRODUCT_HEADERS);
  var rowIndex = findRowIndex_(sheet, PRODUCT_HEADERS, 'id', p.id);
  var oldImage = '';
  if (rowIndex > 0) {
    oldImage = String(sheet.getRange(rowIndex, PRODUCT_HEADERS.indexOf('image') + 1).getValue() || '');
  }
  var values = PRODUCT_HEADERS.map(function (h) { return p[h]; });
  if (rowIndex > 0) {
    sheet.getRange(rowIndex, 1, 1, PRODUCT_HEADERS.length).setValues([values]);
  } else {
    sheet.appendRow(values);
  }
  // 換圖時把舊圖移到雲端硬碟垃圾桶，避免佔空間（其他產品還在用同一張就不刪）
  if (oldImage && oldImage !== p.image) trashImageIfUnused_(sheet, oldImage);
  clearProductCache_();
  return { ok: true, product: p, message: '已儲存' };
}

function deleteProduct_(id) {
  if (!id) return { ok: false, error: '缺少產品 id' };
  var sheet = sheet_(PRODUCTS_SHEET);
  var rowIndex = findRowIndex_(sheet, PRODUCT_HEADERS, 'id', String(id));
  if (rowIndex < 0) return { ok: false, error: '找不到這項產品' };
  var oldImage = String(sheet.getRange(rowIndex, PRODUCT_HEADERS.indexOf('image') + 1).getValue() || '');
  sheet.deleteRow(rowIndex);
  if (oldImage) trashImageIfUnused_(sheet, oldImage);
  clearProductCache_();
  return { ok: true, message: '已刪除' };
}

function setStatus_(id, status) {
  if (!id) return { ok: false, error: '缺少產品 id' };
  if (VALID_STATUSES.indexOf(status) === -1) {
    return { ok: false, error: '狀態不正確（draft / active / disabled）' };
  }
  var sheet = sheet_(PRODUCTS_SHEET);
  var rowIndex = findRowIndex_(sheet, PRODUCT_HEADERS, 'id', String(id));
  if (rowIndex < 0) return { ok: false, error: '找不到這項產品' };
  sheet.getRange(rowIndex, PRODUCT_HEADERS.indexOf('status') + 1).setValue(status);
  sheet.getRange(rowIndex, PRODUCT_HEADERS.indexOf('updated_at') + 1)
    .setValue(new Date().toISOString());
  clearProductCache_();
  return { ok: true, id: String(id), status: status, message: '狀態已更新' };
}

function isInStock_(p) {
  var v = String((p && p.in_stock) || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function setInStock_(id, inStock) {
  if (!id) return { ok: false, error: '缺少產品 id' };
  var sheet = ensureSheet_(PRODUCTS_SHEET, PRODUCT_HEADERS);
  var rowIndex = findRowIndex_(sheet, PRODUCT_HEADERS, 'id', String(id));
  if (rowIndex < 0) return { ok: false, error: '找不到這項產品' };
  var value = (inStock === true || String(inStock).toLowerCase() === 'true' || String(inStock) === '1') ? '1' : '';
  sheet.getRange(rowIndex, PRODUCT_HEADERS.indexOf('in_stock') + 1).setValue(value);
  sheet.getRange(rowIndex, PRODUCT_HEADERS.indexOf('updated_at') + 1)
    .setValue(new Date().toISOString());
  clearProductCache_();
  return { ok: true, id: String(id), in_stock: value, message: value ? '已標示現貨' : '已取消現貨標示' };
}

function saveCategory_(input) {
  var c = {
    section: String(input.section || ''),
    category_id: String(input.category_id || '').trim(),
    name_zh: String(input.name_zh || '').trim(),
    name_en: String(input.name_en || '').trim(),
    sort: toNumber_(input.sort, 99)
  };
  if (VALID_SECTIONS.indexOf(c.section) === -1) return { ok: false, error: '區域不正確' };
  if (!c.category_id) return { ok: false, error: '分類代號不能空白' };
  if (!c.name_zh && !c.name_en) return { ok: false, error: '分類名稱至少填一個' };

  var sheet = sheet_(CATEGORIES_SHEET);
  var rows = readRows_(sheet, CATEGORY_HEADERS);
  var rowIndex = -1;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].section === c.section && rows[i].category_id === c.category_id) {
      rowIndex = i + 2; // 第 1 列是表頭
      break;
    }
  }
  var values = CATEGORY_HEADERS.map(function (h) { return c[h]; });
  if (rowIndex > 0) {
    sheet.getRange(rowIndex, 1, 1, CATEGORY_HEADERS.length).setValues([values]);
  } else {
    sheet.appendRow(values);
  }
  clearProductCache_();
  return { ok: true, category: c, message: '分類已儲存' };
}

function deleteCategory_(section, categoryId) {
  var sheet = sheet_(CATEGORIES_SHEET);
  var rows = readRows_(sheet, CATEGORY_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].section === section && rows[i].category_id === categoryId) {
      sheet.deleteRow(i + 2);
      return { ok: true, message: '分類已刪除（已使用此分類的產品不會被刪除）' };
    }
  }
  return { ok: false, error: '找不到這個分類' };
}

// 從圖片網址取出 Drive 檔案 id（支援 thumbnail?id= 與 /file/d/ 兩種格式）
function driveFileIdFromUrl_(url) {
  var s = String(url || '');
  var m = s.match(/[?&]id=([-\w]{10,})/) || s.match(/\/file\/d\/([-\w]{10,})/);
  return m ? m[1] : '';
}

// 舊圖若沒有其他產品在用、且位於產品圖片資料夾，就移到垃圾桶（30天內可還原）
function trashImageIfUnused_(sheet, imageUrl) {
  try {
    var fileId = driveFileIdFromUrl_(imageUrl);
    if (!fileId) return;
    var imgCol = PRODUCT_HEADERS.indexOf('image') + 1;
    var lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      var urls = sheet.getRange(2, imgCol, lastRow - 1, 1).getValues();
      for (var i = 0; i < urls.length; i++) {
        if (driveFileIdFromUrl_(urls[i][0]) === fileId) return; // 還有產品在用
      }
    }
    var file = DriveApp.getFileById(fileId);
    var folderId = imageFolder_().getId();
    var parents = file.getParents();
    var inFolder = false;
    while (parents.hasNext()) {
      if (parents.next().getId() === folderId) { inFolder = true; break; }
    }
    if (inFolder) file.setTrashed(true);
  } catch (e) { /* 刪舊圖失敗不影響儲存 */ }
}

function uploadImage_(body) {
  var base64 = String(body.base64 || '');
  // 允許傳入 data URL（data:image/png;base64,xxxx），自動去掉前綴。
  var comma = base64.indexOf(',');
  if (base64.indexOf('data:') === 0 && comma > -1) base64 = base64.slice(comma + 1);
  if (!base64) return { ok: false, error: '沒有收到圖片資料' };

  var mimeType = String(body.mimeType || 'image/jpeg');
  var filename = String(body.filename || ('product-' + Date.now() + '.jpg'));

  var folder = imageFolder_();
  var blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType, filename);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  var fileId = file.getId();
  return {
    ok: true,
    fileId: fileId,
    // thumbnail 網址適合直接放進 <img src>
    url: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1200',
    viewUrl: 'https://drive.google.com/file/d/' + fileId + '/view',
    message: '圖片已上傳'
  };
}

function changePassword_(body) {
  if (!checkPassword_(body.oldPassword)) {
    return { ok: false, error: '舊密碼錯誤' };
  }
  var newPassword = String(body.newPassword || '');
  if (newPassword.length < 6) {
    return { ok: false, error: '新密碼至少 6 個字元' };
  }
  setSetting_('admin_password', newPassword);
  return { ok: true, message: '密碼已更新，下次登入請用新密碼' };
}

/* ============================================================
 * 工具函式
 * ============================================================ */

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function sheet_(name) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('找不到分頁「' + name + '」，請先執行 setup()');
  return sheet;
}

function ensureSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
  } else {
    // 既有分頁補上新欄位表頭（只加在最後，不動既有欄位順序與資料）
    var existing = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0]
      .map(function (h) { return String(h).trim(); });
    headers.forEach(function (h) {
      if (existing.indexOf(h) === -1) {
        sheet.getRange(1, existing.length + 1).setValue(h);
        existing.push(h);
      }
    });
  }
  return sheet;
}

/** 依表頭把每一列讀成物件；數字欄位 sort 轉成數字，其餘轉字串。 */
function readRows_(sheet, headers) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values
    .filter(function (row) {
      return row.some(function (cell) { return String(cell).trim() !== ''; });
    })
    .map(function (row) {
      var obj = {};
      headers.forEach(function (h, i) {
        obj[h] = (h === 'sort') ? toNumber_(row[i], 99) : String(row[i] == null ? '' : row[i]);
      });
      return obj;
    });
}

function findRowIndex_(sheet, headers, keyHeader, keyValue) {
  var col = headers.indexOf(keyHeader) + 1;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var values = sheet.getRange(2, col, lastRow - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(keyValue)) return i + 2;
  }
  return -1;
}

function readSettings_() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SETTINGS_SHEET);
  var settings = {};
  if (!sheet || sheet.getLastRow() < 2) return settings;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  values.forEach(function (row) {
    var key = String(row[0] || '').trim();
    if (key) settings[key] = String(row[1] == null ? '' : row[1]);
  });
  return settings;
}

function setSetting_(key, value) {
  var sheet = ensureSheet_(SETTINGS_SHEET, SETTING_HEADERS);
  var rowIndex = findRowIndex_(sheet, SETTING_HEADERS, 'key', key);
  if (rowIndex > 0) {
    sheet.getRange(rowIndex, 2).setValue(value);
  } else {
    sheet.appendRow([key, value]);
  }
}

function getPassword_() {
  var saved = readSettings_().admin_password;
  return saved ? saved : DEFAULT_PASSWORD;
}

function checkPassword_(password) {
  return typeof password === 'string' && password !== '' && password === getPassword_();
}

function imageFolder_() {
  var settings = readSettings_();
  if (settings.drive_folder_id) {
    try {
      return DriveApp.getFolderById(settings.drive_folder_id);
    } catch (e) { /* 資料夾被刪掉就重建 */ }
  }
  var folder = DriveApp.createFolder('林楊五金產品圖片');
  setSetting_('drive_folder_id', folder.getId());
  return folder;
}

function normalizeProduct_(input) {
  var p = {};
  PRODUCT_HEADERS.forEach(function (h) {
    p[h] = (input[h] == null) ? '' : String(input[h]).trim();
  });
  p.sort = toNumber_(input.sort, 99);
  p.price = (input.price == null) ? '' : String(input.price).trim();
  p.in_stock = (input.in_stock === true || String(input.in_stock).toLowerCase() === 'true' || String(input.in_stock) === '1') ? '1' : '';
  return p;
}

function generateId_(section) {
  return section + '-' + Date.now().toString(36) + '-' +
    Math.random().toString(36).slice(2, 7);
}

function splitLines_(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s !== ''; });
}

function toNumber_(value, fallback) {
  var n = Number(value);
  return isNaN(n) ? fallback : n;
}

function bySort_(a, b) {
  var diff = toNumber_(a.sort, 99) - toNumber_(b.sort, 99);
  if (diff !== 0) return diff;
  return String(a.name_zh || '').localeCompare(String(b.name_zh || ''), 'zh-Hant');
}

/** 英文欄位空白時，自動把中文翻譯成英文（使用者有填就不覆蓋）。 */
function autoTranslate_(p) {
  try {
    if (!p.name_en && p.name_zh) p.name_en = LanguageApp.translate(p.name_zh, 'zh-TW', 'en');
    if (!p.description_en && p.description_zh) p.description_en = LanguageApp.translate(p.description_zh, 'zh-TW', 'en');
    if (!p.specs_en && p.specs_zh) p.specs_en = LanguageApp.translate(p.specs_zh, 'zh-TW', 'en');
  } catch (e) { /* 翻譯失敗不擋儲存，英文留空白 */ }
}
