// The package is built locally. Store the entries without compression, mimetype first.
(() => {
  function zip(files) {
    const encoder = new TextEncoder();
    const local = [], directory = [];
    let offset = 0;
    for (const [path, text] of Object.entries(files)) {
      const name = encoder.encode(path), bytes = encoder.encode(text.startsWith(xml) ? text.replace(/>\n +</g, "><") : text);
      let crc = -1;
      for (const byte of bytes) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(12, 33, true); // 1980-01-01
      header.setUint32(14, ~crc, true);
      header.setUint32(18, bytes.length, true);
      header.setUint32(22, bytes.length, true);
      header.setUint16(26, name.length, true);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      new Uint8Array(record.buffer).set(new Uint8Array(header.buffer, 4), 6);
      record.setUint32(42, offset, true);
      local.push(header, name, bytes);
      directory.push(record, name);
      offset += 30 + name.length + bytes.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, directory.length / 2, true);
    end.setUint16(10, directory.length / 2, true);
    end.setUint32(12, directory.reduce((n, part) => n + part.byteLength, 0), true);
    end.setUint32(16, offset, true);
    return new Blob([...local, ...directory, end], { type: files.mimetype });
  }

  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const base = "http://www.hancom.co.kr/hwpml/2011";
  // Hancom requires the full namespace list, including unused prefixes.
  const namespaces = `xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app"
    xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"
    xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph"
    xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"
    xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"
    xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"
    xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history"
    xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page"
    xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:opf="http://www.idpf.org/2007/opf/"
    xmlns:ooxmlchart="http://www.hancom.co.kr/hwpml/2016/ooxmlchart"
    xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar"
    xmlns:epub="http://www.idpf.org/2007/ops"
    xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"`;
  const languages = ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"];
  const attrs = n => languages.map(lang => `${lang}="${n}"`).join(" ");
  const escape = s => s.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  function border(id, color) {
    const edges = ["left", "right", "top", "bottom"].map(side =>
      `<hh:${side}Border type="${id === 1 ? "NONE" : "SOLID"}" width="0.12 mm" color="#333333"/>`).join("");
    return `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">
      <hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>
      ${edges}<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>
      ${color ? `<hc:fillBrush><hc:winBrush faceColor="${color}" hatchColor="#000000" alpha="0"/></hc:fillBrush>` : ""}
    </hh:borderFill>`;
  }

  function paragraphStyle(id, align) {
    return `<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">
      <hh:align horizontal="${align}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>
      <hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>
      <hh:autoSpacing eAsianEng="0" eAsianNum="0"/>
      <hh:margin>${["intent","left","right","prev","next"].map(k => `<hc:${k} value="0" unit="HWPUNIT"/>`).join("")}</hh:margin>
      <hh:lineSpacing type="PERCENT" value="130" unit="HWPUNIT"/>
      <hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/>
    </hh:paraPr>`;
  }

  function header(emptyColor) {
    return `${xml}<hh:head ${namespaces} version="1.5" secCnt="1">
      <hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>
      <hh:refList>
        <hh:fontfaces itemCnt="7">${languages.map(lang => `<hh:fontface lang="${lang.toUpperCase()}" fontCnt="1"><hh:font id="0" face="함초롬돋움" type="TTF" isEmbedded="0"/></hh:fontface>`).join("")}</hh:fontfaces>
        <hh:borderFills itemCnt="4">${border(1)}${border(2)}${border(3, "#E8DDEF")}${border(4, emptyColor)}</hh:borderFills>
        <hh:charProperties itemCnt="2">${[0,1].map(id => `<hh:charPr id="${id}" height="1000" textColor="#000000" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">
          <hh:fontRef ${attrs(0)}/><hh:ratio ${attrs(100)}/><hh:spacing ${attrs(0)}/><hh:relSz ${attrs(100)}/><hh:offset ${attrs(0)}/>
          ${id ? "<hh:bold/>" : ""}<hh:underline type="NONE" shape="SOLID" color="#000000"/><hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#B2B2B2" offsetX="10" offsetY="10"/>
        </hh:charPr>`).join("")}</hh:charProperties>
        <hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>
        <hh:paraProperties itemCnt="2">${paragraphStyle(0,"LEFT")}${paragraphStyle(1,"CENTER")}</hh:paraProperties>
        <hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>
      </hh:refList>
      <hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>
      <hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption>
      <hh:trackchageConfig flags="56"/>
    </hh:head>`;
  }

  function section(rows) {
    const widths = rows[0].length === 5 ? [4800,3500,27700,7000,7000] : [4800,3500,27700,14000];
    const margin = 'left="350" right="350" top="250" bottom="250"';
    const p = (body, align = 0) => `<hp:p id="2147483648" paraPrIDRef="${align}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${body}</hp:p>`;
    let total = 0;
    const table = rows.map((row, r) => {
      const cells = row.map(value => value.split(/\r\n?|\n/));
      const height = 700 + 1300 * Math.max(...cells.map(lines => lines.length));
      total += height;
      return "<hp:tr>" + cells.map((lines, c) => {
        const fill = !r ? 3 : c >= 3 && !row[c].trim() ? 4 : 2;
        const body = lines.map(line => p(`<hp:run charPrIDRef="${r ? 0 : 1}"><hp:t>${escape(line)}</hp:t></hp:run>`, r && c === 2 ? 0 : 1)).join("");
        return `<hp:tc name="" header="${r ? 0 : 1}" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${fill}">
          <hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${body}</hp:subList>
          <hp:cellAddr colAddr="${c}" rowAddr="${r}"/><hp:cellSpan colSpan="1" rowSpan="1"/>
          <hp:cellSz width="${widths[c]}" height="${height}"/><hp:cellMargin ${margin}/>
        </hp:tc>`;
      }).join("") + "</hp:tr>";
    }).join("");
    const page = `<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">
      <hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/>
      <hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>
      <hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>
      <hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>
      <hp:pagePr landscape="WIDELY" width="59528" height="84186" gutterType="LEFT_ONLY">
      <hp:margin header="0" footer="0" gutter="0" left="4764" right="4764" top="4600" bottom="4600"/></hp:pagePr>
      <hp:footNotePr>
      <hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/>
      <hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/>
      <hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/>
      <hp:numbering type="CONTINUOUS" newNum="1"/>
      <hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>
      <hp:endNotePr>
      <hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/>
      <hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/>
      <hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="850"/>
      <hp:numbering type="CONTINUOUS" newNum="1"/>
      <hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr>
      <hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">
      <hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>
      <hp:pageBorderFill type="EVEN" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">
      <hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>
      <hp:pageBorderFill type="ODD" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">
      <hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill></hp:secPr>
      <hp:ctrl>
      <hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>`;
    const object = `<hp:tbl id="1" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="${rows.length}" colCnt="${widths.length}" cellSpacing="0" borderFillIDRef="2" noAdjust="0">
      <hp:sz width="50000" widthRelTo="ABSOLUTE" height="${total}" heightRelTo="ABSOLUTE" protect="0"/>
      <hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>
      <hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin ${margin}/>${table}</hp:tbl>`;
    return `${xml}<hs:sec ${namespaces}>${p(`<hp:run charPrIDRef="0">${page}</hp:run><hp:run charPrIDRef="0">${object}<hp:t/></hp:run>`)}</hs:sec>`;
  }

  globalThis.createVacationHwpx = (rows, emptyColor = "#E2E5E9") => zip({
    mimetype: "application/hwp+zip",
    "version.xml": `${xml}<hv:HCFVersion xmlns:hv="${base}/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="1" xmlVersion="1.5" application="aanah" appVersion="1.0"/>`,
    "Contents/header.xml": header(emptyColor),
    "Contents/section0.xml": section(rows),
    "Preview/PrvText.txt": rows.map(row => row.join("\t")).join("\r\n"),
    "settings.xml": `${xml}<ha:HWPApplicationSetting xmlns:ha="${base}/app"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>`,
    "Contents/content.hpf": `${xml}<opf:package ${namespaces} version="" unique-identifier="" id="">
      <opf:metadata><opf:title>휴가 중 교육활동 계획</opf:title><opf:language>ko</opf:language></opf:metadata>
      <opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/><opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest>
      <opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>`,
    "META-INF/container.xml": `${xml}<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/><ocf:rootfile full-path="META-INF/container.rdf" media-type="application/rdf+xml"/></ocf:rootfiles></ocf:container>`,
    "META-INF/container.rdf": `${xml}<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:pkg="http://www.hancom.co.kr/hwpml/2016/meta/pkg#">
      <rdf:Description rdf:about=""><pkg:hasPart rdf:resource="Contents/header.xml"/><pkg:hasPart rdf:resource="Contents/section0.xml"/><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#Document"/></rdf:Description>
      <rdf:Description rdf:about="Contents/header.xml"><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#HeaderFile"/></rdf:Description>
      <rdf:Description rdf:about="Contents/section0.xml"><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#SectionFile"/></rdf:Description>
    </rdf:RDF>`,
    "META-INF/manifest.xml": `${xml}<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>`
  });
})();
