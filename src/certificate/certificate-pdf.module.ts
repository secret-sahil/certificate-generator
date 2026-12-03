import { Module } from '@nestjs/common';
import { CertificatePdfService } from './certificate-pdf.service';

@Module({
  providers: [CertificatePdfService],
  exports: [CertificatePdfService],
})
export class CertificatePdfModule {}
