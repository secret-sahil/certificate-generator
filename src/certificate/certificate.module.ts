import { Module } from '@nestjs/common';
import { CertificateService } from './certificate.service';
import { CertificateController } from './certificate.controller';
import { MailModule } from 'src/mail/mail.module';
import { CertificatePdfModule } from './certificate-pdf.module';

@Module({
  imports: [MailModule, CertificatePdfModule],
  controllers: [CertificateController],
  providers: [CertificateService],
})
export class CertificateModule {}
