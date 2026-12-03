import { access } from 'node:fs/promises';
import { Job } from 'bullmq';
import { MailHandler } from './mail-handler.interface';
import { EmailAttachment, EmailProvider } from '../providers/email.provider';
import { CertificateJobData } from '../types/certificate';
import CertificateEmail from 'emails/certificate-email';
import { CertificatePdfService } from 'src/certificate/certificate-pdf.service';

export class CertificateMailHandler implements MailHandler {
  jobName = 'certificate-email';

  constructor(
    private readonly email: EmailProvider,
    private readonly certificatePdf: CertificatePdfService,
  ) {}

  private async getAttachment(
    data: CertificateJobData,
  ): Promise<EmailAttachment | null> {
    if (data.certificatePdfPath) {
      await access(data.certificatePdfPath);
      return {
        filename: 'certificate.pdf',
        path: data.certificatePdfPath,
        contentType: 'application/pdf',
      };
    }

    if (data.pdfOptions) {
      return {
        filename: 'certificate.pdf',
        content: await this.certificatePdf.generate(data.pdfOptions),
        contentType: 'application/pdf',
      };
    }

    return null;
  }

  async handle(job: Job<CertificateJobData>) {
    const attachment = await this.getAttachment(job.data);

    await this.email.send({
      to: job.data.email,
      subject: 'Your Certificate 📄',
      react: CertificateEmail({
        name: job.data.name,
        toEmail: job.data.email,
        certificateDownloadUrl: job.data.certificateDownloadUrl,
      }),
      attachments: attachment ? [attachment] : undefined,
    });
  }
}
