# Appli PHP (Apache + mod_php). Construire depuis la racine du dépôt :
#   docker build -f php/Dockerfile -t parole-php .
FROM php:8.3-apache
RUN a2enmod rewrite headers \
 && rm -f /etc/apache2/sites-enabled/000-default.conf \
 && sed -ri 's/^ServerTokens .*/ServerTokens Prod/; s/^ServerSignature .*/ServerSignature Off/' /etc/apache2/conf-available/security.conf
COPY php/apache.conf /etc/apache2/sites-enabled/parole.conf
COPY php/php.ini /usr/local/etc/php/conf.d/parole.ini
COPY public/ /var/www/public/
COPY php/api.php /var/www/php/api.php
COPY php/lib/ /var/www/php/lib/
ENV APP_ENV=production DATA_DIR=/data
RUN mkdir -p /data && chown www-data:www-data /data && chmod 700 /data
VOLUME /data
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS http://127.0.0.1/healthz || exit 1
