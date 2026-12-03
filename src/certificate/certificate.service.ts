import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  CertificateDto,
  CreateCertificateDto,
} from './dto/create-certificate.dto';
import { UpdateCertificateDto } from './dto/update-certificate.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { MailService } from 'src/mail/mail.service';
import { EnvironmentVariables } from 'src/env.validation';
import { ConfigService } from '@nestjs/config';
import { CertificatePdfService } from './certificate-pdf.service';

@Injectable()
export class CertificateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly certificatePdf: CertificatePdfService,
    readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  private readonly generatedCertificatesDir = resolve(
    process.cwd(),
    'public',
    'generated_certificates',
  );

  private isUniqueConstraintError(error: unknown): error is {
    code: string;
    meta?: { target?: unknown };
  } {
    if (!error || typeof error !== 'object') {
      return false;
    }

    return (
      'code' in error &&
      typeof (error as { code?: unknown }).code === 'string' &&
      (error as { code: string }).code === 'P2002'
    );
  }

  async getCertificatePdfByCertificateId(certificateId: string) {
    const certificate = await this.prisma.certificate.findUnique({
      where: { certificateId },
    });

    if (!certificate) {
      throw new NotFoundException(
        `Certificate not found for certificateId: ${certificateId}`,
      );
    }

    const pdfBuffer = await this.certificatePdf.generate({
      name: certificate.name,
      course: certificate.course,
      issuedAt: certificate.issuedAt.toISOString().slice(0, 10),
      certificateId: certificate.certificateId,
      templateFile: certificate.template,
      grades: certificate.grades,
    });

    return {
      certificate,
      fileName: `${certificate.certificateId}.pdf`,
      pdfBuffer,
    };
  }

  async getCertificatePublicDetailsByCertificateId(certificateId: string) {
    return this.prisma.certificate.findUnique({
      where: { certificateId },
      select: {
        certificateId: true,
        name: true,
        course: true,
        template: true,
        grades: true,
        issuedAt: true,
      },
    });
  }

  async getCertificatePreviewPngByCertificateId(certificateId: string) {
    const { pdfBuffer } =
      await this.getCertificatePdfByCertificateId(certificateId);

    const pdfjsLib =
      (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
        getDocument: (options: {
          data: Uint8Array;
          disableWorker: boolean;
        }) => {
          promise: Promise<{
            getPage: (pageNumber: number) => Promise<{
              getViewport: (options: { scale: number }) => {
                width: number;
                height: number;
              };
              render: (options: {
                canvasContext: unknown;
                viewport: { width: number; height: number };
              }) => { promise: Promise<void> };
            }>;
          }>;
        };
      };

    const canvasLib = (await import('@napi-rs/canvas')) as unknown as {
      createCanvas: (
        width: number,
        height: number,
      ) => {
        getContext: (contextId: '2d') => unknown;
        toBuffer: (mimeType: 'image/png') => Buffer;
      };
    };

    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
      disableWorker: true,
    }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1.4 });

    const canvas = canvasLib.createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    const context = canvas.getContext('2d');

    await page.render({
      canvasContext: context,
      viewport,
    }).promise;

    return {
      pngBuffer: canvas.toBuffer('image/png'),
      fileName: `${certificateId}.png`,
    };
  }

  async getUniqueCertificateId(): Promise<string> {
    // Generate a random alphanumeric string of length 5 and prefix it with "HM-"
    const id = `HM-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const existing = await this.prisma.certificate.findUnique({
      where: { certificateId: id },
    });
    if (existing) {
      return this.getUniqueCertificateId(); // Recursively generate a new ID if collision occurs
    }
    return id;
  }

  async create(createCertificateDto: CreateCertificateDto) {
    if (
      createCertificateDto.password !== this.config.get('CERTIFICATE_PASSWORD')
    ) {
      throw new UnauthorizedException('Invalid password');
    }

    if (!createCertificateDto.sendOnlyEmail) {
      await mkdir(this.generatedCertificatesDir, { recursive: true });
    }

    const template =
      (createCertificateDto.template || 'sawayam.pdf').trim() || 'sawayam.pdf';

    const CONCURRENCY_LIMIT = 10; // Tune based on CPU/DB pool size

    const results: Array<CertificateDto> = [];
    const skipped: Array<CertificateDto> = [];

    // Pre-generate all unique IDs in one batch to avoid sequential async calls
    const certificateIds = await Promise.all(
      createCertificateDto.certificates.map(() =>
        this.getUniqueCertificateId(),
      ),
    );

    // Process in batches to avoid overwhelming DB connection pool
    for (
      let i = 0;
      i < createCertificateDto.certificates.length;
      i += CONCURRENCY_LIMIT
    ) {
      const batch = createCertificateDto.certificates.slice(
        i,
        i + CONCURRENCY_LIMIT,
      );
      const batchIds = certificateIds.slice(i, i + CONCURRENCY_LIMIT);

      const batchResults = await Promise.allSettled(
        batch.map((cert, idx) =>
          this.processSingleCertificate({
            cert,
            certificateId: batchIds[idx],
            template,
            createCertificateDto,
          }),
        ),
      );

      for (const result of batchResults) {
        if (result.status === 'fulfilled') {
          const { type, data } = result.value;
          if (type === 'skipped') skipped.push(data);
          else results.push(data);
        } else {
          throw result.reason; // Re-throw unexpected errors
        }
      }
    }

    return {
      count: results.length,
      certificates: results,
      skippedCount: skipped.length,
      skipped,
    };
  }

  // Extracted helper — processes one cert fully in parallel
  private async processSingleCertificate({
    cert,
    certificateId,
    template,
    createCertificateDto,
  }: {
    cert: CertificateDto;
    certificateId: string;
    template: string;
    createCertificateDto: CreateCertificateDto;
  }): Promise<{
    type: 'success' | 'skipped';
    data: CertificateDto & {
      template: string;
      reason?: string;
      certificatePdfPath?: string;
      certificateId?: string;
      isEmailQueued?: boolean;
    };
  }> {
    const issuedAt = cert.issuedAt ? new Date(cert.issuedAt) : new Date();
    const certificatePdfPath = join(
      this.generatedCertificatesDir,
      `${certificateId}.pdf`,
    );
    const pdfOptions = {
      name: cert.name,
      course: cert.course,
      issuedAt: issuedAt.toISOString().slice(0, 10),
      certificateId,
      templateFile: template,
      grades: cert.grades,
    };

    // Run PDF generation and DB insert concurrently where possible
    const tasks: Promise<any>[] = [];

    if (!createCertificateDto.sendOnlyEmail) {
      tasks.push(
        this.certificatePdf
          .generate(pdfOptions)
          .then((pdfBuffer) => writeFile(certificatePdfPath, pdfBuffer)),
      );
    }

    if (createCertificateDto.saveToDatabase) {
      tasks.push(
        this.prisma.certificate.create({
          data: {
            certificateId,
            email: cert.email,
            name: cert.name,
            course: cert.course,
            grades: cert.grades,
            template,
            issuedAt,
          },
        }),
      );
    }

    try {
      await Promise.all(tasks);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        // Clean up the written PDF file if DB insert was a duplicate
        if (!createCertificateDto.sendOnlyEmail) {
          await unlink(certificatePdfPath).catch(() => {});
        }
        return {
          type: 'skipped',
          data: {
            email: cert.email,
            name: cert.name,
            course: cert.course,
            template,
            reason:
              'Skipped duplicate (email + course + template already exists)',
          },
        };
      }
      throw error;
    }

    if (createCertificateDto.sendEmail) {
      // Fire-and-forget — queue handles the rest
      void this.mailService.sendCertificateEmail({
        certificateId,
        name: cert.name,
        email: cert.email,
        certificateDownloadUrl:
          this.certificatePdf.getVerificationUrl(certificateId),
        // sendOnlyEmail: nothing is written to disk; the mail worker renders
        // the PDF in memory from these options and attaches it.
        ...(createCertificateDto.sendOnlyEmail
          ? { certificatePdfPath: null, pdfOptions }
          : { certificatePdfPath }),
      });
    }

    return {
      type: 'success',
      data: {
        certificateId,
        email: cert.email,
        name: cert.name,
        course: cert.course,
        template,
        issuedAt: issuedAt.toISOString(),
        certificatePdfPath,
        isEmailQueued: createCertificateDto.sendEmail,
      },
    };
  }

  findAll() {
    return this.prisma.certificate.findMany({
      orderBy: { issuedAt: 'desc' },
    });
  }

  update(id: string, updateCertificateDto: UpdateCertificateDto) {
    const data = {
      ...updateCertificateDto,
      issuedAt: updateCertificateDto.issuedAt
        ? new Date(updateCertificateDto.issuedAt)
        : undefined,
    };

    return this.prisma.certificate.update({
      where: { id },
      data,
    });
  }

  remove(id: string) {
    return this.prisma.certificate.delete({ where: { id } });
  }
}
