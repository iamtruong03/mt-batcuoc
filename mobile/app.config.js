// Phần cấu hình cần tính toán; mọi thứ khác nằm trong app.json.
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withStringsXml } = require('expo/config-plugins');

// Tên hiện dưới biểu tượng trên Android. "name" trong app.json để không dấu vì nó còn dùng
// làm tên dự án Xcode; iOS lấy tên có dấu từ ios.infoPlist.CFBundleDisplayName.
const DISPLAY_NAME = 'MT BắtCuốc';

// Thông báo đẩy trên Android cần Firebase. Chỉ gắn tệp khi đã tải về từ Firebase,
// để chưa có tệp vẫn build được (khi đó app chạy được nhưng chưa nhận thông báo đẩy).
const GOOGLE_SERVICES = './google-services.json';

function withAndroidLabel(config) {
  return withStringsXml(config, (c) => {
    c.modResults = AndroidConfig.Strings.setStringItem([{ $: { name: 'app_name' }, _: DISPLAY_NAME }], c.modResults);
    return c;
  });
}

module.exports = ({ config }) => {
  if (fs.existsSync(path.join(__dirname, GOOGLE_SERVICES))) {
    config.android = { ...config.android, googleServicesFile: GOOGLE_SERVICES };
  }
  return withAndroidLabel(config);
};
