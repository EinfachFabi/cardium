'use strict';

const fs = require('node:fs');
const path = require('node:path');
const ResEdit = require('resedit');

/**
 * electron-builder afterPack hook for Windows builds.
 * Replaces the stock Electron executable icon group (id: 1) with build-resources/icon.ico
 * and updates PE VersionInfo metadata while preserving the ELECTRONASAR integrity resource.
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') {
    return;
  }

  const productFilename = context.packager.appInfo.productFilename;
  const exePath = path.join(context.appOutDir, `${productFilename}.exe`);
  const icoPath = path.resolve(__dirname, 'icon.ico');

  const exeData = fs.readFileSync(exePath);
  const icoData = fs.readFileSync(icoPath);

  const exe = ResEdit.NtExecutable.from(exeData, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const hadAsarIntegrity = res.entries.some(
    (entry) => entry.type === 'INTEGRITY' && entry.id === 'ELECTRONASAR',
  );

  // Replace icon group id: 1 (en-US, 1033) with all resolutions from build-resources/icon.ico
  const iconFile = ResEdit.Data.IconFile.from(icoData);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    1033,
    iconFile.icons.map((item) => item.data),
  );

  // Update Windows PE VersionInfo metadata
  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (viList.length > 0) {
    const vi = viList[0];
    const langs = vi.getAllLanguagesForStringValues();
    const langInfo = langs[0] || { lang: 1033, codepage: 1200 };
    const version = context.packager.appInfo.version || '0.2.0';
    const parts = version.split('.').map((n) => Number.parseInt(n, 10) || 0);

    vi.setFileVersion(parts[0] || 0, parts[1] || 0, parts[2] || 0, 0, langInfo.lang);
    vi.setProductVersion(parts[0] || 0, parts[1] || 0, parts[2] || 0, 0, langInfo.lang);
    vi.setStringValues(langInfo, {
      ProductName: 'Cardium Address Book',
      FileDescription: 'Cardium Address Book',
      CompanyName: 'Cardium Contributors',
      InternalName: 'Cardium Address Book',
      OriginalFilename: `${productFilename}.exe`,
      FileVersion: version,
      ProductVersion: version,
    });
    vi.outputToResourceEntries(res.entries);
  }

  if (hadAsarIntegrity) {
    const stillHasAsarIntegrity = res.entries.some(
      (entry) => entry.type === 'INTEGRITY' && entry.id === 'ELECTRONASAR',
    );
    if (!stillHasAsarIntegrity) {
      throw new Error('ELECTRONASAR integrity resource was lost while patching executable resources.');
    }
  }

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
};
