import type { CertificatePdfOptions } from 'src/certificate/certificate-pdf.service';

export type CertificateJobData = {
  certificateId: string;
  name: string;
  email: string;
  certificateDownloadUrl: string;
  certificatePdfPath?: string | null;
  // When set (and there is no file path), the worker renders the PDF in
  // memory and attaches it, so nothing is written to disk.
  pdfOptions?: CertificatePdfOptions;
};
