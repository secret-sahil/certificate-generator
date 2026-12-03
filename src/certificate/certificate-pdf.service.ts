import { Injectable } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  PDFDocument,
  rgb,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib/cjs';
import fontkit from '@pdf-lib/fontkit';
import QRCode from 'qrcode';

export type CertificatePdfOptions = {
  name: string;
  course: string;
  issuedAt: string;
  certificateId: string;
  templateFile: string;
  grades?: string | null;
};

@Injectable()
export class CertificatePdfService {
  private readonly templatesDir = resolve(
    process.cwd(),
    'public',
    'certificate_templates',
  );

  private readonly fontsDir = resolve(process.cwd(), 'public', 'fonts');

  // Templates and fonts are a few MB each, so keep them in memory instead of
  // re-reading them from disk for every certificate.
  private readonly fileCache = new Map<string, Promise<Buffer>>();

  private readCached(path: string) {
    let bytes = this.fileCache.get(path);
    if (!bytes) {
      bytes = readFile(path);
      bytes.catch(() => this.fileCache.delete(path));
      this.fileCache.set(path, bytes);
    }
    return bytes;
  }

  getVerificationUrl(certificateId: string) {
    return `https://certify.hopingminds.com/certificate/${certificateId}`;
  }

  async generate(options: CertificatePdfOptions) {
    const templatePath = join(this.templatesDir, options.templateFile);

    if (!existsSync(templatePath)) {
      throw new Error(`Template not found: ${options.templateFile}`);
    }

    const headingFontPath = join(this.fontsDir, 'heading.ttf');
    const bodyFontPath = join(this.fontsDir, 'body.ttf');

    const [templateBytes, headingFontBytes, bodyFontBytes] = await Promise.all([
      this.readCached(templatePath),
      this.readCached(headingFontPath),
      this.readCached(bodyFontPath),
    ]);

    const pdfDoc = await PDFDocument.load(templateBytes);
    pdfDoc.registerFontkit(
      fontkit as unknown as Parameters<typeof pdfDoc.registerFontkit>[0],
    );

    const headingFont = await pdfDoc.embedFont(headingFontBytes);
    const bodyFont = await pdfDoc.embedFont(bodyFontBytes);

    const [firstPage] = pdfDoc.getPages();
    const { width, height } = firstPage.getSize();

    const drawCenteredText = ({
      page,
      text,
      y,
      size,
      font,
      color,
    }: {
      page: PDFPage;
      text: string;
      y: number;
      size: number;
      font: PDFFont;
      color: RGB;
    }) => {
      const textWidth = font.widthOfTextAtSize(text, size);
      page.drawText(text, {
        x: (width - textWidth) / 2,
        y,
        size,
        font,
        color,
      });
    };

    const drawText = ({
      page,
      text,
      x,
      y,
      size,
      font,
      color,
    }: {
      page: PDFPage;
      text: string;
      x: number;
      y: number;
      size: number;
      font: PDFFont;
      color: RGB;
    }) => {
      page.drawText(text, {
        x,
        y,
        size,
        font,
        color,
      });
    };

    // const headingColor = rgb(0.14, 0.2, 0.3);
    const bodyColor = rgb(0.1, 0.1, 0.1);

    if (options.templateFile.toLowerCase().includes('sawayam')) {
      drawCenteredText({
        page: firstPage,
        text: options.name,
        y: height * 0.59,
        size: 38,
        font: headingFont,
        color: bodyColor,
      });

      drawCenteredText({
        page: firstPage,
        text: options.course,
        y: height * 0.44,
        size: 18,
        font: bodyFont,
        color: bodyColor,
      });

      drawText({
        page: firstPage,
        text: options.issuedAt,
        x: width * 0.146,
        y: height * 0.17,
        size: 14,
        font: bodyFont,
        color: bodyColor,
      });

      drawCenteredText({
        page: firstPage,
        text: `Certificate ID: ${options.certificateId}`,
        y: height * 0.01,
        size: 12,
        font: bodyFont,
        color: rgb(0.35, 0.35, 0.35),
      });
    } else if (options.templateFile.toLocaleLowerCase().includes('anna')) {
      drawCenteredText({
        page: firstPage,
        text: options.name,
        y: height * 0.635,
        size: 38,
        font: headingFont,
        color: bodyColor,
      });

      drawCenteredText({
        page: firstPage,
        text: options.course,
        y: height * 0.422,
        size: 18,
        font: bodyFont,
        color: bodyColor,
      });

      drawText({
        page: firstPage,
        text: options.issuedAt,
        x: width * 0.146,
        y: height * 0.17,
        size: 14,
        font: bodyFont,
        color: bodyColor,
      });

      if (options.grades) {
        drawText({
          page: firstPage,
          text: options.grades,
          x: width * 0.285,
          y: height * 0.17,
          size: 14,
          font: bodyFont,
          color: bodyColor,
        });
      }

      drawCenteredText({
        page: firstPage,
        text: `Certificate ID: ${options.certificateId}`,
        y: height * 0.01,
        size: 12,
        font: bodyFont,
        color: rgb(0.35, 0.35, 0.35),
      });
    } else if (options.templateFile.toLocaleLowerCase().includes('kln')) {
      drawCenteredText({
        page: firstPage,
        text: options.name,
        y: height * 0.635,
        size: 38,
        font: headingFont,
        color: bodyColor,
      });

      drawCenteredText({
        page: firstPage,
        text: options.course,
        y: height * 0.422,
        size: 18,
        font: bodyFont,
        color: bodyColor,
      });

      drawText({
        page: firstPage,
        text: options.issuedAt,
        x: width * 0.146,
        y: height * 0.17,
        size: 14,
        font: bodyFont,
        color: bodyColor,
      });

      drawCenteredText({
        page: firstPage,
        text: `Certificate ID: ${options.certificateId}`,
        y: height * 0.01,
        size: 12,
        font: bodyFont,
        color: rgb(0.35, 0.35, 0.35),
      });
    }

    const qrCodeDataUrl = await QRCode.toDataURL(
      this.getVerificationUrl(options.certificateId),
      {
        margin: 1,
        width: 300,
      },
    );

    const qrCodeImageBytes = Buffer.from(
      qrCodeDataUrl.split(',')[1] ?? '',
      'base64',
    );
    const qrImage = await pdfDoc.embedPng(qrCodeImageBytes);

    const qrSize = 40;
    firstPage.drawImage(qrImage, {
      x: (width - qrSize - 24) * 0.045,
      y: qrSize * 0.98,
      width: qrSize,
      height: qrSize,
    });

    return Buffer.from(await pdfDoc.save());
  }
}
