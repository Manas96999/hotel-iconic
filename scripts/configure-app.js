const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const target = (process.argv[2] || 'pos').toLowerCase();

const configs = {
  pos: {
    appId: 'com.hoteliconic.pos',
    appName: 'Iconic POS',
    url: 'https://hotel-iconic.vercel.app/pos',
    scheme: 'com.hoteliconic.pos',
    iconSrc: 'icon-pos-512.png'
  },
  captain: {
    appId: 'com.hoteliconic.captain',
    appName: 'Iconic Captain',
    url: 'https://hotel-iconic.vercel.app/captain',
    scheme: 'com.hoteliconic.captain',
    iconSrc: 'icon-captain-512.png'
  },
  admin: {
    appId: 'com.hoteliconic.admin',
    appName: 'Iconic Admin',
    url: 'https://hotel-iconic.vercel.app/admin/dashboard',
    scheme: 'com.hoteliconic.admin',
    iconSrc: 'icon-owner-512.png'
  }
};

const cfg = configs[target];
if (!cfg) {
  console.error(`Unknown target: ${target}. Use 'pos', 'captain', or 'admin'.`);
  process.exit(1);
}

const rootDir = path.resolve(__dirname, '..');

// 1. Update root capacitor.config.json
const capConfigPath = path.join(rootDir, 'capacitor.config.json');
let capConfig = {};
try {
  capConfig = JSON.parse(fs.readFileSync(capConfigPath, 'utf8'));
} catch (e) {
  capConfig = { webDir: "cap-web", bundledWebRuntime: false };
}

capConfig.appId = cfg.appId;
capConfig.appName = cfg.appName;
capConfig.webDir = 'cap-web';
capConfig.server = {
  url: cfg.url,
  cleartext: true
};
capConfig.android = {
  allowMixedContent: true,
  captureInput: true,
  webContentsDebuggingEnabled: false
};

fs.writeFileSync(capConfigPath, JSON.stringify(capConfig, null, 2));
console.log(`✓ Updated root capacitor.config.json for ${cfg.appName} -> ${cfg.url}`);

// 2. Update android/app/src/main/res/values/strings.xml
const stringsPath = path.join(rootDir, 'android/app/src/main/res/values/strings.xml');
if (fs.existsSync(stringsPath)) {
  const stringsContent = `<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">${cfg.appName}</string>
    <string name="title_activity_main">${cfg.appName}</string>
    <string name="package_name">${cfg.appId}</string>
    <string name="custom_url_scheme">${cfg.scheme}</string>
</resources>
`;
  fs.writeFileSync(stringsPath, stringsContent);
  console.log(`✓ Updated strings.xml with app_name: "${cfg.appName}" and package_name: "${cfg.appId}"`);
}

// 3. Update android/app/build.gradle applicationId
const gradlePath = path.join(rootDir, 'android/app/build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradleContent = fs.readFileSync(gradlePath, 'utf8');
  gradleContent = gradleContent.replace(
    /applicationId\s+["'][^"']+["']/,
    `applicationId "${cfg.appId}"`
  );
  fs.writeFileSync(gradlePath, gradleContent);
  console.log(`✓ Updated build.gradle with applicationId: "${cfg.appId}"`);
}

// 4. Update android/app/src/main/assets/capacitor.config.json
const assetsCapPath = path.join(rootDir, 'android/app/src/main/assets/capacitor.config.json');
if (fs.existsSync(assetsCapPath)) {
  fs.writeFileSync(assetsCapPath, JSON.stringify(capConfig, null, 2));
  console.log(`✓ Updated android assets capacitor.config.json`);
}

// 5. Update Android Mipmap App Icons for the target app
async function updateAndroidIcons() {
  const srcIcon = path.join(rootDir, 'public', 'icons', cfg.iconSrc);
  const resDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');

  if (fs.existsSync(srcIcon) && fs.existsSync(resDir)) {
    const mipmaps = {
      'mipmap-mdpi': 48,
      'mipmap-hdpi': 72,
      'mipmap-xhdpi': 96,
      'mipmap-xxhdpi': 144,
      'mipmap-xxxhdpi': 192
    };

    for (const [folder, size] of Object.entries(mipmaps)) {
      const targetFolder = path.join(resDir, folder);
      if (fs.existsSync(targetFolder)) {
        await sharp(srcIcon).resize(size, size).toFile(path.join(targetFolder, 'ic_launcher.png'));
        await sharp(srcIcon).resize(size, size).toFile(path.join(targetFolder, 'ic_launcher_round.png'));
        await sharp(srcIcon).resize(size, size).toFile(path.join(targetFolder, 'ic_launcher_foreground.png'));
      }
    }
    const anyDpiDir = path.join(resDir, 'mipmap-anydpi-v26');
    for (const xmlName of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
      const xmlPath = path.join(anyDpiDir, xmlName);
      if (fs.existsSync(xmlPath)) fs.unlinkSync(xmlPath);
    }
    console.log(`✓ Updated Android launcher icons for ${cfg.appName} using ${cfg.iconSrc}`);
  }
}

updateAndroidIcons().then(() => {
  console.log(`\n🎉 Successfully configured build target for: ${cfg.appName} (${cfg.appId})\n`);
}).catch(console.error);
