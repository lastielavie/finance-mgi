// Mapping COA harian Kas & Bank per cabang.
// Sumber: Pandora-Stack/Tools/Accurate-Journal/data/accounts/*.json
// Roles: SETORAN_TUNAI -> Kas Di Kasir, QR -> QRIS, EDC -> EDC, BSI_OPS -> BSI OPS.
// OV/AR tidak punya role di JSON, jadi dicocokkan dari nama akun.

export const COA_MAP = {
  "bintara": {
    "kas": {
      "code": "1101-102",
      "name": "Kas di Kasir"
    },
    "qris": {
      "code": "1102-017",
      "name": "QRIS"
    },
    "edc": {
      "code": "1102-018",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "1102-016",
      "name": "BSI Ops 6000006527 an MFlash Bintara"
    },
    "ov": {
      "code": "1101-105",
      "name": "Kas OV diluar AR (Garansi Garansi)"
    },
    "ar": {
      "code": "1101-106",
      "name": "Kas AR diluar OV (Kecelakaan Kerja)"
    }
  },
  "ceger": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010211",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010210",
      "name": "BSI Ops 6000006511 an MFlash Ceger"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "cibinong": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "110107",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010207",
      "name": "BSI Ops 9000006626 an MFlash Cibinong"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "cibubur": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI Bank Syariah Indonesia"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops an MFlash Cibubur"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "cikampek": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010201",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops an MFlash Cikampek"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "cilangkap": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI Bank Syariah Indonesia"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops an MFlash Cilangkap"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "cimanggis": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI Bank Syariah Indonesia"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops an MFlash Cimanggis"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "cinere": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010208",
      "name": "EDC BSI Galih P 036101001155567"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops MGI Tiga Indo 9391999977"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Garansi)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "condet": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010212",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010213",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010211",
      "name": "BSI Ops 6000006562 an MFlash Condet"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Garansi)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "dramaga": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010210",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010211",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010209",
      "name": "BSI Ops 6000006554 an MFlash Dramaga"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "jatibening": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010212",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010201",
      "name": "EDC BRI"
    },
    "bsi": {
      "code": "11010211",
      "name": "BSI Ops 6000006578 an MFlash Jatibening"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Garansi)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "jatimulya": {
    "kas": {
      "code": "11010102",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010211",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010210",
      "name": "BSI Ops 6000006546 an MFlash Jatimulya"
    },
    "ov": {
      "code": "11010104",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010109",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "jatiwaringin": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI Bank Syariah Indonesia"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops an MFlash Jatiwaringin 6000009871"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "klender": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010203",
      "name": "QRIS"
    },
    "edc": {
      "code": "110102011",
      "name": "EDC BSI MGI Tiga Indo 7290122257"
    },
    "bsi": {
      "code": "110102100",
      "name": "BSI Ops MGI Tiga Indo 7290122257"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "pejaten": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010212",
      "name": "EDC BSI Bank Syariah Indonesia"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops an MFlash Pejaten"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "radjiman": {
    "kas": {
      "code": "11010105",
      "name": "Uang Cash di Kasir"
    },
    "qris": {
      "code": "11010214",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010215",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010213",
      "name": "BSI Ops 6000006538 an MFlash Radjiman"
    },
    "ov": {
      "code": "11010106",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010107",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "sawangan": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010209",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010210",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010208",
      "name": "BSI Ops 6000006589 an MFlash Sawangan"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Garansi)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "telukjambe-karawang": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010202",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010201",
      "name": "EDC BSI 6000009774"
    },
    "bsi": {
      "code": "11010203",
      "name": "BSI Ops 6000009774 an MFlash Karawang"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi Service)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  },
  "warbong": {
    "kas": {
      "code": "11010101",
      "name": "Kas Di Kasir"
    },
    "qris": {
      "code": "11010210",
      "name": "QRIS"
    },
    "edc": {
      "code": "11010211",
      "name": "EDC BSI"
    },
    "bsi": {
      "code": "11010209",
      "name": "BSI Ops 6000006597 an MFlash Warbong"
    },
    "ov": {
      "code": "11010103",
      "name": "Kas OV Diluar AR (Garansi)"
    },
    "ar": {
      "code": "11010104",
      "name": "Kas AR Diluar OV (Kecelakaan Kerja)"
    }
  }
};

export const DAILY_ROWS = [
  { key: 'kas', label: 'Kas Di Kasir', role: 'kas' },
  { key: 'edc', label: 'EDC', role: 'edc' },
  { key: 'bsi', label: 'BSI OPS', role: 'bsi' },
  { key: 'qris', label: 'QRIS', role: 'qris' },
  { key: 'ovAr', label: 'OV/AR', role: 'ov' }
];

// Slug di ACCURATE_BRANCHES kadang tidak sama persis dengan nama file JSON.
// Cocokkan lewat slug, alias, lalu nama cabang.
const normalizeKey = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const COA_ALIASES = {
  sawangandepok: 'sawangan',
  sawangan: 'sawangan',
  telukjambe: 'telukjambe-karawang',
  telukjambekarawang: 'telukjambe-karawang',
  karawang: 'telukjambe-karawang'
};

const COA_KEYS = Object.keys(COA_MAP).sort((a, b) => b.length - a.length);
const ALIAS_KEYS = Object.keys(COA_ALIASES).sort((a, b) => b.length - a.length);

export function resolveCoa(branch) {
  if (!branch) return null;
  if (COA_MAP[branch.id]) return COA_MAP[branch.id];

  const idKey = normalizeKey(branch.id);
  if (COA_ALIASES[idKey]) return COA_MAP[COA_ALIASES[idKey]];

  const nameKey = normalizeKey(branch.name);
  const alias = ALIAS_KEYS.find((key) => nameKey.includes(key));
  if (alias) return COA_MAP[COA_ALIASES[alias]];

  const key = COA_KEYS.find((candidate) => nameKey.includes(normalizeKey(candidate)));
  return key ? COA_MAP[key] : null;
}
