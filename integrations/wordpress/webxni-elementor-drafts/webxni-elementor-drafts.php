<?php
/**
 * Plugin Name: WebXNI Elementor Drafts
 * Description: Let an approved WordPress editor prepare separate, unpublished Elementor page drafts from Studio.
 * Version: 1.0.0
 * Requires at least: 6.4
 * Requires PHP: 8.1
 * License: GPL-2.0-or-later
 */
namespace WebXNI\Builder;
defined('ABSPATH') || exit;
require_once __DIR__ . '/fields.php';
require_once __DIR__ . '/drafts.php';

const EDITOR = 'webxni_builder_editor';
const PROFILE = 'webxni-drafts/v1';

function site_origin(): string {
    $url = wp_parse_url(home_url('/'));
    if (!is_array($url) || ($url['scheme'] ?? '') !== 'https' || ($url['path'] ?? '/') !== '/'
        || !isset($url['host']) || isset($url['port']) || isset($url['user'])) return '';
    return 'https://' . strtolower($url['host']);
}

function enabled_user(): int {
    $setting = get_option(EDITOR);
    if (!is_array($setting) || !site_origin() || ($setting['site'] ?? '') !== site_origin()) return 0;
    return absint($setting['id'] ?? 0);
}

function editor_ok($user): bool {
    return $user instanceof \WP_User && user_can($user,'edit_pages') && user_can($user,'edit_others_pages')
        && user_can($user,'edit_published_pages') && !user_can($user,'manage_options') && !is_super_admin($user->ID);
}

function settings() {
    if (!current_user_can('manage_options')) wp_die('Access denied.');
    $notice = '';
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        check_admin_referer('webxni_builder_editor');
        $login = isset($_POST['editor']) && is_string($_POST['editor']) ? trim(wp_unslash($_POST['editor'])) : '';
        $candidate = $login !== '' ? get_user_by('login',$login) : false;
        if ($login === '') {
            delete_option(EDITOR);
            $notice = 'Access removed. Existing drafts remain in WordPress.';
        } elseif (!site_origin() || !editor_ok($candidate) || !wp_is_application_passwords_supported()) {
            $notice = 'Check HTTPS, application password support and the dedicated non-administrator editor account.';
        } else {
            update_option(EDITOR,['site'=>site_origin(),'id'=>(int)$candidate->ID],false);
            $notice = 'Editor approved for this installation.';
        }
    }
    $user = get_userdata(enabled_user());
    echo '<div class="wrap"><h1>WebXNI Elementor drafts</h1>';
    if ($notice) echo '<p role="status">'.esc_html($notice).'</p>';
    echo '<p>Choose a dedicated editor for this site. Existing application passwords for that user can access these draft tools. Revoke unused passwords in the user profile.</p>';
    echo '<p>Studio can read supported fields on published pages and create separate drafts. Review drafts under Pages. Publish changes separately in the native editor.</p>';
    echo '<form method="post">';
    wp_nonce_field('webxni_builder_editor');
    echo '<p><label for="wx-editor">Editor username</label> <input type="text" name="editor" id="wx-editor" autocomplete="off" value="'.esc_attr($user ? $user->user_login : '').'"></p>';
    echo '<p>Clear the username and save to disconnect. No password is needed on this screen.</p>';
    submit_button('Save editor');
    echo '</form></div>';
}
add_action('admin_menu', static function() {
    add_options_page('WebXNI Elementor drafts','WebXNI drafts','manage_options','webxni-drafts',__NAMESPACE__.'\\settings');
});
register_deactivation_hook(__FILE__,static function() { delete_option(EDITOR); });

// A successful WordPress application-password authentication on this request
// is required, in addition to the editor allowlist and per-page capabilities.
add_action('application_password_did_authenticate',static function($user) {
    if ($user instanceof \WP_User) $GLOBALS['webxni_builder_app_user'] = (int)$user->ID;
});

function reject(int $status = 403): \WP_Error {
    return new \WP_Error('webxni_builder_denied','Draft tool unavailable.',['status'=>$status]);
}
function permission(\WP_REST_Request $r) {
    $id = get_current_user_id();
    if (!$id || !is_ssl() || !site_origin() || $id !== enabled_user() || $id !== ($GLOBALS['webxni_builder_app_user'] ?? 0)
        || !editor_ok(wp_get_current_user()) || $r->get_header('x-webxni-builder') !== '1'
        || !in_array($r->get_method(),['GET','POST'],true) || !defined('ELEMENTOR_VERSION')
        || version_compare(ELEMENTOR_VERSION,'3.32.4','<') || version_compare(ELEMENTOR_VERSION,'5.0','>=')) return reject();
    $params = $r->get_url_params();
    if (isset($params['page']) && !current_user_can('edit_post',(int)$params['page'])) return reject();
    if (isset($params['media']) && !current_user_can('edit_post',(int)$params['media'])) return reject();
    if ($r->get_method()==='POST' && (!$r->is_json_content_type() || strlen($r->get_body())>49152)) return reject(400);
    return true;
}

function endpoint(\WP_REST_Request $request) {
    try {
        $params = $request->get_url_params();
        if (isset($params['library'])) {
            $result = library_page((int)$params['library']);
        } elseif (isset($params['media'])) {
            $result = image_value((int)$params['media']);
            if (!$result) return reject(422);
        } else {
            $page = (int)$params['page'];
            $original = snapshot($page,'publish');
            if (!$original) return reject(409);
            if (isset($params['key'])) {
                $result = $request->get_method()==='POST'
                    ? create_draft($page,$original,$params['key'],$request->get_json_params())
                    : recover_draft($page,$original,$params['key']);
            } else {
                $result = $original['public'];
            }
        }
        if (is_wp_error($result)) return $result;
        $response = new \WP_REST_Response($result);
        $response->header('Cache-Control','private, no-store');
        $response->header('Vary','Authorization');
        return $response;
    } catch (\Throwable $unexpected) {
        return reject(409);
    }
}

add_action('rest_api_init',static function() {
    $options = ['callback'=>__NAMESPACE__.'\\endpoint','permission_callback'=>__NAMESPACE__.'\\permission'];
    $page = '/pages/(?P<page>[1-9][0-9]{0,8})';
    register_rest_route(PROFILE,$page,['methods'=>'GET']+$options);
    register_rest_route(PROFILE,'/library/(?P<library>[1-9][0-9]{0,2})',['methods'=>'GET']+$options);
    register_rest_route(PROFILE,'/images/(?P<media>[1-9][0-9]{0,8})',['methods'=>'GET']+$options);
    register_rest_route(PROFILE,$page.'/drafts/(?P<key>[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})',
        ['methods'=>'GET,POST']+$options);
});

add_action('rest_api_init',static function() {
    register_rest_field('page','webxni_elementor',[
        'get_callback'=>static function($post) {
            $id=(int)($post['id'] ?? 0);
            return $id && current_user_can('edit_post',$id) && get_post_meta($id,'_elementor_edit_mode',true)==='builder';
        },
        'schema'=>['type'=>'boolean','context'=>['edit'],'readonly'=>true]
    ]);
});
